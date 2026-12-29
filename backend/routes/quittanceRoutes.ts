// backend/routes/quittanceRoutes.ts
// ⚠️ RÈGLE ARCHITECTURE : Ne jamais utiliser pool.query() directement dans ce fichier.
// Toutes les requêtes passent par req.dbClient fourni par tenantGuard.
// Isolation multi-tenant par filtrage owner explicite (manual_quittances n'a pas de policy RLS).

import { Router, Response } from 'express';
import { body, param } from 'express-validator';
import { AuthenticatedRequest } from '../middleware/authMiddleware';
import permissions from '../middleware/permissionMiddleware';
import { tenantGuard } from '../middleware/tenantGuard';
import { validate } from '../middleware/validate';
// Filtre d'isolation par propriétaire : version unique et testée (utils/ownerScope.ts).
import { getEffectiveOwnerIds, getValidOwnerIds } from '../utils/ownerScope';
import { resolveAgencyUserId } from '../utils/templateAgency';
import { avecProprietaire } from '../services/RappelsLoyerService';
import { receiptService, DocumentLoyer } from '../services/ReceiptService';
import { COULEUR_DEFAUT, IdentiteAgence, couleurLisible, enregistrerIdentite, erreurLogo, identiteDuCompte } from '../services/IdentiteAgenceService';

const router = Router();

// lease_id obligatoire : il rattache la quittance à un bail réel et sert à dériver l'owner.
const createRules = [
    body('lease_id').notEmpty().withMessage('lease_id est obligatoire').bail().isInt({ min: 1 }).withMessage('lease_id invalide'),
    body('montant').notEmpty().withMessage('Le montant est obligatoire').bail().isFloat({ gt: 0 }).withMessage('Montant invalide (> 0)'),
    body('periode').notEmpty().withMessage('La période est obligatoire').bail().isString().isLength({ max: 50 }).withMessage('Période invalide'),
    body('locataire').optional({ nullable: true }).isString().isLength({ max: 255 }).withMessage('Locataire invalide'),
    body('bien').optional({ nullable: true }).isString().isLength({ max: 255 }).withMessage('Bien invalide'),
    body('date_emission').optional({ nullable: true, checkFalsy: true }).isISO8601().withMessage('Date invalide (ISO 8601)'),
];

// GET /api/quittances - Liste des quittances manuelles (owner-scopées)
router.get('/', permissions.canRead('finance'), tenantGuard, async (req: AuthenticatedRequest, res: Response) => {
    const dbClient = (req as any).dbClient;
    const effectiveOwnerIds = getEffectiveOwnerIds(req);
    try {
        if (effectiveOwnerIds.length === 0) return res.json([]);
        const result = await dbClient.query(
            `SELECT * FROM manual_quittances WHERE owner_id = ANY($1::int[]) ORDER BY created_at DESC`,
            [effectiveOwnerIds]
        );
        res.json(result.rows);
    } catch (error) {
        console.error('Error fetching manual quittances:', error);
        res.status(500).json({ message: 'Erreur serveur' });
    }
});

// POST /api/quittances - Enregistrer une quittance manuelle
router.post('/', permissions.canWrite('finance'), tenantGuard, validate(createRules), async (req: AuthenticatedRequest, res: Response) => {
    const dbClient = (req as any).dbClient;
    const effectiveOwnerIds = getEffectiveOwnerIds(req);
    try {
        if (effectiveOwnerIds.length === 0) {
            return res.status(403).json({ message: 'Aucun propriétaire associé à ce compte.' });
        }
        const { lease_id, locataire, bien, periode, montant, date_emission } = req.body;

        // [SÉCURITÉ] Vérifie l'appartenance du bail à l'un des owners gérés ET dérive l'owner réel.
        // On récupère aussi le nom du propriétaire (= bailleur) pour l'afficher sur la quittance.
        const leaseRes = await dbClient.query(
            `SELECT l.owner_id, o.name AS proprietaire_name, o.address AS proprietaire_adresse, o.phone AS proprietaire_tel
             FROM leases l JOIN owners o ON l.owner_id = o.id
             WHERE l.id = $1 AND l.owner_id = ANY($2::int[])`,
            [lease_id, effectiveOwnerIds]
        );
        if (leaseRes.rows.length === 0) {
            return res.status(404).json({ message: 'Bail introuvable ou accès refusé' });
        }
        const ownerId = leaseRes.rows[0].owner_id;
        const proprietaireName = leaseRes.rows[0].proprietaire_name || '';
        const proprietaireAdresse = leaseRes.rows[0].proprietaire_adresse || null;
        const proprietaireTel = leaseRes.rows[0].proprietaire_tel || null;

        const emission = date_emission || new Date();
        const year = new Date(emission).getFullYear();

        // Numéro lisible dérivé de l'id (séquentiel) → on insère puis on fixe le numéro.
        await dbClient.query('BEGIN');
        try {
            const ins = await dbClient.query(
                `INSERT INTO manual_quittances
                    (owner_id, lease_id, locataire_name, proprietaire_name, proprietaire_adresse, proprietaire_tel, bien, periode, montant, date_emission, created_by)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
                 RETURNING id`,
                [ownerId, lease_id, locataire || '', proprietaireName, proprietaireAdresse, proprietaireTel, bien || '', periode, montant, emission, req.userId || null]
            );
            const id = ins.rows[0].id;
            const numero = `QUI-MAN-${year}-${String(id).padStart(4, '0')}`;
            const upd = await dbClient.query(
                'UPDATE manual_quittances SET numero = $1 WHERE id = $2 RETURNING *',
                [numero, id]
            );
            await dbClient.query('COMMIT');
            res.status(201).json(upd.rows[0]);
        } catch (txErr) {
            await dbClient.query('ROLLBACK');
            throw txErr;
        }
    } catch (error) {
        console.error('Error creating manual quittance:', error);
        res.status(500).json({ message: 'Erreur serveur' });
    }
});

// ── Identité de l'agence et PDF ──────────────────────────────────────────────

const texte = (champ: string, max: number, message: string) =>
    body(champ).optional({ nullable: true }).isString().withMessage(message).bail().trim().isLength({ max }).withMessage(message);
const identiteRules = [
    body('nom').isString().withMessage("Indiquez le nom de l'agence").bail().trim().isLength({ min: 2, max: 120 }).withMessage("Le nom de l'agence doit contenir entre 2 et 120 caractères"),
    texte('adresse', 200, 'Adresse trop longue'), texte('ville', 80, 'Ville trop longue'), texte('telephone', 60, 'Téléphone trop long'),
    body('email').optional({ nullable: true, checkFalsy: true }).trim().isEmail().withMessage('Email invalide').isLength({ max: 120 }).withMessage('Email trop long'),
    body('couleur').matches(/^#[0-9a-fA-F]{6}$/).withMessage('Couleur invalide').bail()
        .custom(couleurLisible).withMessage('Cette couleur est trop claire pour être lue sur papier blanc.'),
    body('logo').optional({ nullable: true, checkFalsy: true }).isString().withMessage('Logo invalide').bail()
        .custom((v: string) => { const e = erreurLogo(v); if (e) throw new Error(e); return true; }),
];
const idRules = [param('id').isInt({ min: 1 }).withMessage('Identifiant invalide')];
const lireIdentite = (b: any): IdentiteAgence => ({
    nom: b.nom, adresse: b.adresse || null, ville: b.ville || null, telephone: b.telephone || null,
    email: b.email || null, couleur: b.couleur, logo: b.logo || null,
});
const envoyerPdf = (res: Response, pdf: Buffer, nom: string) =>
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${nom.replace(/[^\w-]/g, '_')}.pdf"`, 'Cache-Control': 'no-store', 'Access-Control-Expose-Headers': 'Content-Disposition' }).send(pdf);
const echec = (res: Response, error: any, contexte: string) => {
    if (error?.statusCode) return res.status(error.statusCode).json({ message: error.message });
    console.error(contexte, error);
    return res.status(500).json({ message: 'Erreur serveur' });
};

// GET /api/quittances/identite - En-tête de l'agence, prérempli avec le compte s'il n'est pas encore réglé
router.get('/identite', permissions.canWrite('finance'), tenantGuard, async (req: AuthenticatedRequest, res: Response) => {
    const db = (req as any).dbClient;
    try {
        const agenceId = await resolveAgencyUserId(req, db);
        const identite = await identiteDuCompte(db, agenceId);
        const u = identite ? null : (await db.query('SELECT nom, telephone, email FROM users WHERE id = $1', [agenceId])).rows[0];
        res.json({
            ...(identite ?? { nom: u?.nom || '', adresse: null, ville: null, telephone: u?.telephone || null, email: u?.email || null, couleur: COULEUR_DEFAUT, logo: null }),
            modifiable: agenceId === Number(req.userId) && !req.user?.isGuest,
        });
    } catch (error) { echec(res, error, 'Error reading agency identity:'); }
});

// PUT /api/quittances/identite - Réservé au compte principal : un collaborateur changerait l'en-tête de toute l'agence
router.put('/identite', permissions.canWrite('finance'), tenantGuard, validate(identiteRules), async (req: AuthenticatedRequest, res: Response) => {
    const db = (req as any).dbClient;
    try {
        const agenceId = await resolveAgencyUserId(req, db);
        if (agenceId !== Number(req.userId) || req.user?.isGuest) return res.status(403).json({ message: "Seul le compte principal de l'agence peut modifier la quittance." });
        await enregistrerIdentite(db, agenceId, lireIdentite(req.body));
        res.json({ message: 'Quittance enregistrée' });
    } catch (error) { echec(res, error, 'Error saving agency identity:'); }
});

// POST /api/quittances/apercu - Exemple avec l'en-tête en cours de saisie, sans rien enregistrer
router.post('/apercu', permissions.canWrite('finance'), validate(identiteRules), async (req: AuthenticatedRequest, res: Response) => {
    const aujourdhui = new Date().toISOString().slice(0, 10);
    const exemple: DocumentLoyer = {
        ...receiptService.construire({
            id: 0, montant: 85000, rang: 1, cumul: 85000, type: 'loyer', loyer_du: 80000, charges_mensuelles: 5000, date_paiement: aujourdhui, mode_paiement: 'especes',
            locataire: 'Nom du locataire', bailleur: 'Nom du propriétaire', lot_type: 'Appartement', ref_lot: 'A2', immeuble: "Nom de l'immeuble",
        }), numero: 'EXEMPLE',
    };
    try { envoyerPdf(res, await receiptService.creerPdf(exemple, lireIdentite(req.body)), 'Exemple_quittance'); }
    catch (error) { echec(res, error, 'Error previewing receipt:'); }
});

/**
 * Propriétaire (parmi ceux du compte) à qui appartient la ligne, ou null. On les essaie un par un dans leur propre
 * contexte : pour un gestionnaire de plusieurs propriétaires, le cloisonnement de la base cache tout sans lui.
 */
async function proprietaireDe(req: AuthenticatedRequest, table: 'payments' | 'manual_quittances'): Promise<number | null> {
    const db = (req as any).dbClient;
    for (const ownerId of getValidOwnerIds(req)) {
        const r = await avecProprietaire(db, ownerId, () => db.query(`SELECT 1 FROM ${table} WHERE id = $1 AND owner_id = $2`, [req.params.id, ownerId])) as { rows: unknown[] };
        if (r.rows.length) return ownerId;
    }
    return null;
}

const routePdf = (table: 'payments' | 'manual_quittances') => async (req: AuthenticatedRequest, res: Response) => {
    const db = (req as any).dbClient, id = Number(req.params.id);
    try {
        const ownerId = await proprietaireDe(req, table);
        if (!ownerId) return res.status(404).json({ message: 'Quittance introuvable ou accès refusé' });
        const agenceId = await resolveAgencyUserId(req, db);
        const { doc, identite } = await avecProprietaire(db, ownerId, () =>
            table === 'payments' ? receiptService.duPaiement(db, id, agenceId) : receiptService.deLaSaisie(db, id, ownerId, agenceId));
        envoyerPdf(res, await receiptService.creerPdf(doc, identite), `${doc.titre.split(' ')[0] === 'Quittance' ? 'Quittance' : 'Recu'}_${doc.numero}`);
    } catch (error) { echec(res, error, 'Error generating receipt PDF:'); }
};
router.get('/paiement/:id/pdf', permissions.canRead('finance'), tenantGuard, validate(idRules), routePdf('payments'));
router.get('/:id/pdf', permissions.canRead('finance'), tenantGuard, validate(idRules), routePdf('manual_quittances'));

export default router;
