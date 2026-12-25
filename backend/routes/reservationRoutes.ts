// backend/routes/reservationRoutes.ts
import { Router, Request, Response } from 'express';
import { body, param } from 'express-validator';
import rateLimit from 'express-rate-limit';
import type { PoolClient } from 'pg';
// ⚠️ RÈGLE ARCHITECTURE : Ne jamais utiliser pool.query() directement dans les routes protégées.
// Les routes publiques peuvent l'utiliser sous exception, sinon req.dbClient garanti l'isolation RLS.
import pool from '../db/database';
import * as dotenv from 'dotenv';
import { protect, AuthenticatedRequest } from '../middleware/authMiddleware';
// [RLS] filterByOwner et buildOwnerWhereClause supprimés.
// Isolation garantie par PostgreSQL Row-Level Security via tenantGuard.
import { tenantGuard } from '../middleware/tenantGuard';
import { validate } from '../middleware/validate';
// Filtre d'isolation par propriétaire : version unique et testée (utils/ownerScope.ts).
import { scopeByOwner } from '../utils/ownerScope';
import { LOT_PROPOSE_AU_PUBLIC, normaliserTelephone, finTelephone, aujourdhuiBenin, dateEntreeValide } from '../utils/reservationPublique';

dotenv.config();

const router = Router();

// Premier numéro du verrou consultatif des réservations (valeur arbitraire, propre à cet usage).
const VERROU_RESERVATION = 7201;

// /public est NON authentifiée (la plus exposée) → validation importante.
// lot_id est un identifiant composite STRING (ex. "b-5" pour un immeuble), pas un int.
const publicReservationRules = [
    body('lot_id').notEmpty().withMessage('Le lot est obligatoire').bail().isString().isLength({ max: 50 }).withMessage('Lot invalide'),
    body('nom').trim().notEmpty().withMessage('Le nom est obligatoire').bail().isString().isLength({ max: 150 }).withMessage('Nom invalide'),
    body('telephone').notEmpty().withMessage('Le téléphone est obligatoire').bail().isString().isLength({ max: 40 }).withMessage('Téléphone invalide').bail()
        .custom(v => normaliserTelephone(v) !== null).withMessage("Numéro de téléphone invalide. Exemple : 01 97 00 00 00, ou avec l'indicatif du pays (+228…)."),
    body('email').optional({ nullable: true, checkFalsy: true }).isEmail().withMessage('Email invalide'),
    body('prenoms').optional({ nullable: true }).isString().isLength({ max: 150 }).withMessage('Prénoms invalides'),
    body('date_debut').optional({ nullable: true, checkFalsy: true }).isISO8601().withMessage('Date invalide').bail()
        .custom(v => dateEntreeValide(v)).withMessage("La date souhaitée doit être comprise entre aujourd'hui et dans un an."),
    body('type_projet').optional({ nullable: true }).isIn(['location', 'achat']).withMessage('Type de projet invalide'),
    body('message').optional({ nullable: true }).isString().isLength({ max: 2000 }).withMessage('Message trop long'),
];
const reservationIdParam = param('id').isInt({ min: 1 }).withMessage('Identifiant invalide');
const validateReservationRules = [
    reservationIdParam,
    body('statut').notEmpty().withMessage('Statut requis').bail().isIn(['actif', 'refuse']).withMessage('Statut invalide'),
    body('commentaire').optional({ nullable: true }).isString().isLength({ max: 1000 }).withMessage('Commentaire trop long'),
];
const transformReservationRules = [
    reservationIdParam,
    body('date_fin').optional({ nullable: true, checkFalsy: true }).isISO8601().withMessage('Date invalide'),
    body('caution').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Caution invalide'),
    body('avance').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Préfinancement invalide'),
    body('periodicite').optional({ nullable: true }).isString().isLength({ max: 30 }).withMessage('Périodicité invalide'),
];

// --- PUBLIC ROUTES (No Auth) ---

// Anti-abus : route ouverte à tous qui écrit en base. Seules les demandes acceptées comptent
// (une erreur de saisie ne pénalise pas). 10 et non 3 : au Bénin, beaucoup d'abonnés mobiles
// partagent la même adresse IP.
const publicReservationLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 10,
    skipFailedRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: 'Trop de demandes envoyées depuis cette connexion. Réessayez dans une heure.' },
});

/** Prévient les comptes qui gèrent ce propriétaire. Un échec n'annule jamais la demande. */
async function prevenirGestionnaires(ownerId: number | null, message: string): Promise<void> {
    if (!ownerId) return;
    try {
        await pool.query(
            `INSERT INTO notifications (user_id, type, title, message, link, is_read, created_at)
             SELECT DISTINCT ou.user_id, 'info', $2, $3, '/dashboard/reservations', false, NOW()
               FROM owner_user ou
              WHERE ou.owner_id = $1 AND ou.is_active = TRUE`,
            [ownerId, 'Nouvelle demande de réservation', message]
        );
    } catch (error) {
        console.error('[RESERVATION] Notification non envoyée:', error);
    }
}

// [PUBLIC] Route visiteur sans authentification.
// tenantGuard non applicable : aucun JWT disponible.
// owner_id toujours déduit du bien en base, jamais fourni par le client externe.
// POST /api/reservations/public - Créer une demande de réservation (Visiteur)
router.post('/public', publicReservationLimiter, validate(publicReservationRules), async (req: Request, res: Response) => {
    const { lot_id, email, date_debut, type_projet } = req.body;
    const nom = String(req.body.nom).trim();
    const prenoms = String(req.body.prenoms || '').trim();
    const message = String(req.body.message || '').trim();
    const telephone = normaliserTelephone(req.body.telephone) as string; // vérifié par les règles

    // « b-<immeuble> » : ancien lien, valable seulement pour un immeuble loué en entier.
    const [, prefixe, numero] = String(lot_id).match(/^(b-)?(\d{1,9})$/) || [];
    if (!numero) return res.status(400).json({ message: 'Bien invalide' });

    let client: PoolClient | undefined;
    try {
        client = await pool.connect();
        // Contexte RLS neutre (« -1 » : visiteur, comme publicRoutes). La connexion vient du pool et
        // garde le contexte du dernier compte servi : sans ceci, le visiteur en hériterait.
        await client.query("SELECT set_config('app.current_owner_id', '-1', false), set_config('app.current_user_id', '-1', false)");
        await client.query('BEGIN');

        // 1. Le bien doit être proposé au public (même règle que la page publique)
        const lotResult = await client.query(
            `SELECT l.id, l.loyer_mensuel, l.ref_lot, l.est_immeuble_entier, b.nom AS immeuble_nom, b.owner_id
               FROM lots l JOIN buildings b ON l.building_id = b.id
              WHERE ${prefixe ? 'b.id = $1 AND l.est_immeuble_entier' : 'l.id = $1'} AND ${LOT_PROPOSE_AU_PUBLIC}
              LIMIT 1`,
            [parseInt(numero, 10)]
        );
        const lot = lotResult.rows[0];
        if (!lot) {
            await client.query('ROLLBACK');
            return res.status(409).json({ message: "Ce bien n'est plus disponible. Consultez les autres biens proposés." });
        }

        // En production, la RLS n'accepte une ligne de tenants/leases que si son propriétaire est
        // celui du contexte. Le visiteur n'a pas de compte : on se place dans l'agence du bien (lue
        // en base), pour cette transaction seulement (« true » : retour au contexte neutre ensuite).
        await client.query(
            `SELECT set_config('app.current_owner_id', $1::text, true),
                    set_config('app.current_user_id', COALESCE((
                        SELECT MIN(user_id)::text FROM owner_user WHERE owner_id = $1::int AND is_active = TRUE), '-1'), true)`,
            [String(lot.owner_id ?? -1)]
        );

        // Un double clic envoie deux demandes en même temps : ce verrou (libéré au COMMIT) les
        // fait passer l'une après l'autre, pour que la seconde voie la première. Verrou consultatif
        // et non SELECT … FOR UPDATE, qui serait refusé au visiteur si la RLS est active sur lots.
        await client.query('SELECT pg_advisory_xact_lock($1, $2)', [VERROU_RESERVATION, lot.id]);

        // 2. Client déjà connu DE CETTE AGENCE, sinon nouveau prospect. Avant, la recherche se
        // faisait dans toutes les agences : la demande était rattachée au client d'une autre,
        // dont le nom devenait visible.
        const fin = finTelephone(telephone);
        const connu = await client.query(
            `SELECT id, nom, prenoms FROM tenants
              WHERE owner_id IS NOT DISTINCT FROM $1 AND deleted_at IS NULL AND statut IS DISTINCT FROM 'Archivé'
                AND RIGHT(REGEXP_REPLACE(telephone_principal, '\\D', '', 'g'), LENGTH($2::text)) = $2::text
              ORDER BY id LIMIT 1`,
            [lot.owner_id, fin]
        );

        let tenantId: number;
        let nomDifferent = '';
        if (connu.rows[0]) {
            tenantId = connu.rows[0].id;

            // Même client, même bien, demande encore à traiter : on rend sa référence.
            const doublon = await client.query(
                `SELECT reference_bail FROM leases
                  WHERE tenant_id = $1 AND lot_id = $2 AND type_contrat = 'reservation'
                    AND statut = 'en_attente' AND deleted_at IS NULL
                  ORDER BY id DESC LIMIT 1`,
                [tenantId, lot.id]
            );
            if (doublon.rows[0]) {
                await client.query('ROLLBACK');
                return res.status(200).json({
                    message: 'Votre demande est déjà enregistrée',
                    reference: doublon.rows[0].reference_bail,
                    deja_enregistree: true,
                });
            }

            // Numéro connu mais autre nom (téléphone partagé, erreur) : le gestionnaire doit le voir.
            const cle = (a: string, b: string) => `${a} ${b}`.toLowerCase().split(/\s+/).filter(Boolean).sort().join(' ');
            if (cle(nom, prenoms) !== cle(connu.rows[0].nom || '', connu.rows[0].prenoms || '')) {
                nomDifferent = ` [Nom indiqué dans la demande : ${`${prenoms} ${nom}`.trim()}]`;
            }
        } else {
            const nouveau = await client.query(
                `INSERT INTO tenants (nom, prenoms, email, telephone_principal, owner_id, type)
                 VALUES ($1, $2, $3, $4, $5, 'Prospect') RETURNING id`,
                [nom, prenoms, email || null, telephone, lot.owner_id]
            );
            tenantId = nouveau.rows[0].id;
        }

        // 3. Réservation (bail de type 'reservation'). La référence reprend l'identifiant de la
        // ligne : l'ancien compteur (COUNT) redonnait un numéro déjà pris dès qu'une réservation
        // devenait un bail.
        const loyer = Number(lot.loyer_mensuel) || 0;
        // Texte relu par ReservationsList (parseRequest) : garder cette forme.
        const description = `${lot.est_immeuble_entier ? `Immeuble: ${lot.immeuble_nom}. ` : ''}Réservation Web - Projet: ${type_projet || 'location'}. Message: ${message}${nomDifferent}`;
        const { rows: [suite] } = await client.query("SELECT nextval(COALESCE(pg_get_serial_sequence('leases', 'id'), 'leases_id_seq'))::int AS id");
        const reference = `RES-WEB-${aujourdhuiBenin().slice(0, 4)}-${String(suite.id).padStart(4, '0')}`;
        await client.query(
            `INSERT INTO leases (
                id, tenant_id, lot_id, owner_id, reference_bail, type_contrat,
                date_debut, statut, conditions_particulieres, loyer_actuel,
                montant_depot, created_at, gestionnaire_id
            ) VALUES ($1, $2, $3, $4, $5, 'reservation', $6, 'en_attente', $7, $8, $9, NOW(), NULL)`,
            [
                suite.id, tenantId, lot.id, lot.owner_id, reference,
                date_debut ? String(date_debut).slice(0, 10) : aujourdhuiBenin(),
                description, loyer, Math.round(loyer * 0.05),
            ]
        );
        await client.query('COMMIT');

        const bien = lot.est_immeuble_entier ? lot.immeuble_nom : [lot.ref_lot, lot.immeuble_nom].filter(Boolean).join(' · ');
        await prevenirGestionnaires(lot.owner_id, `${`${prenoms} ${nom}`.trim()} (${telephone}) souhaite réserver ${bien}. Référence ${reference}.`);

        res.status(201).json({ message: 'Demande de réservation enregistrée', reference });
    } catch (error) {
        await client?.query('ROLLBACK').catch(() => undefined);
        console.error('Error creating public reservation:', error);
        res.status(500).json({ message: "Votre demande n'a pas pu être enregistrée. Réessayez dans un instant." });
    } finally {
        client?.release();
    }
});

// --- PROTECTED ROUTES (Manager/Owner) ---
router.use(protect);

// GET /api/reservations - List all reservations (filtered by owner via RLS)
// GET /api/reservations/a-traiter - Nombre de demandes en attente (badge du menu).
// Route légère, appelée souvent : même périmètre et mêmes jointures que la liste ci-dessous,
// pour que le badge et l'onglet « à traiter » affichent toujours le même nombre.
router.get('/a-traiter', tenantGuard, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const params: any[] = [];
        const ownerClause = scopeByOwner(req, params, 'l.owner_id');
        const result = await (req as any).dbClient.query(
            `SELECT COUNT(*)::int AS total
               FROM leases l JOIN tenants t ON l.tenant_id = t.id
              WHERE l.type_contrat = 'reservation' AND l.statut = 'en_attente'${ownerClause}`,
            params
        );
        res.json({ total: result.rows[0].total });
    } catch (error) {
        console.error('Error counting reservations:', error);
        res.status(500).json({ message: 'Erreur serveur' });
    }
});

router.get('/', tenantGuard, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const dbClient = (req as any).dbClient;
        const params: any[] = [];
        const ownerClause = scopeByOwner(req, params, 'l.owner_id');

        const result = await dbClient.query(`
            SELECT l.id, l.reference_bail, l.statut, l.date_debut, l.created_at,
                   l.conditions_particulieres, l.loyer_actuel, l.montant_depot,
                   t.nom as locataire_nom, t.prenoms as locataire_prenoms, t.telephone_principal,
                   COALESCE(lot.ref_lot, 'Immeuble Complet') as ref_lot,
                   COALESCE(b.nom, 'Non assigné') as immeuble_nom
            FROM leases l
            JOIN tenants t ON l.tenant_id = t.id
            LEFT JOIN lots lot ON l.lot_id = lot.id
            LEFT JOIN buildings b ON lot.building_id = b.id
            WHERE l.type_contrat = 'reservation'${ownerClause}
            ORDER BY l.created_at DESC
        `, params);
        res.json(result.rows);
    } catch (error) {
        console.error('Error fetching reservations:', error);
        res.status(500).json({ message: 'Erreur serveur' });
    }
});

// POST /api/reservations/:id/validate - Validate or refuse a reservation (with owner check via RLS)
router.post('/:id/validate', tenantGuard, validate(validateReservationRules), async (req: AuthenticatedRequest, res: Response) => {
    try {
        const dbClient = (req as any).dbClient;
        const { id } = req.params;
        const { statut, commentaire } = req.body;

        // Update reservation status and return lot_id
        const params: any[] = [statut, id];
        const ownerClause = scopeByOwner(req, params);
        const checkResult = await dbClient.query(
            `UPDATE leases SET statut = $1, updated_at = NOW() WHERE id = $2 AND type_contrat = 'reservation'${ownerClause} RETURNING lot_id`,
            params
        );
        
        if (checkResult.rowCount === 0) {
            return res.status(404).json({ message: 'Réservation non trouvée ou accès refusé' });
        }

        // If accepted, update lot status to 'reserve' (only if a specific lot is attached)
        if (statut === 'actif') {
            const lot_id = checkResult.rows[0].lot_id;
            if (lot_id) {
                // Update est filtré par RLS si lots a bien RLS, garantissant de ne pas toucher d'autres lots
                await dbClient.query('UPDATE lots SET statut = $1 WHERE id = $2', ['reserve', lot_id]);
            }
        }

        res.json({ message: 'Réservation mise à jour' });
    } catch (error) {
        console.error('Error validating reservation:', error);
        res.status(500).json({ message: 'Erreur serveur' });
    }
});

// POST /api/reservations/:id/transform - Transform validated reservation into lease
router.post('/:id/transform', tenantGuard, validate(transformReservationRules), async (req: AuthenticatedRequest, res: Response) => {
    const dbClient = (req as any).dbClient;
    try {
        const { id } = req.params;
        const { 
            date_fin, 
            caution, 
            avance,
            periodicite = 'mensuel'
        } = req.body;

        await dbClient.query('BEGIN');
        
        // 1. Get the reservation (filtrée par propriétaire : la suite de la transaction
        // ne s'exécute que si le bail appartient à un propriétaire géré par l'appelant)
        const reservationParams: any[] = [id];
        const ownerClause = scopeByOwner(req, reservationParams, 'l.owner_id');
        const reservationResult = await dbClient.query(`
            SELECT l.*, 
                   COALESCE(lot.loyer_mensuel, l.loyer_actuel) as loyer_mensuel, 
                   COALESCE(lot.building_id, l.lot_id) as building_id
            FROM leases l
            LEFT JOIN lots lot ON l.lot_id = lot.id
            WHERE l.id = $1 AND l.type_contrat = 'reservation' AND l.statut = 'actif'${ownerClause}
        `, reservationParams);

        if (reservationResult.rows.length === 0) {
            await dbClient.query('ROLLBACK');
            return res.status(404).json({ message: 'Réservation non trouvée, non validée ou accès refusé' });
        }

        const reservation = reservationResult.rows[0];

        // 2. Generate new lease reference
        const refResult = await dbClient.query("SELECT COUNT(*) FROM leases WHERE type_contrat = 'location'");
        const count = parseInt(refResult.rows[0].count) + 1;
        const newReference = `BAIL-${new Date().getFullYear()}-${String(count).padStart(4, '0')}`;

        // 3. Update the lease: change type_contrat to 'location' and update fields
        const transformResult = await dbClient.query(`
            UPDATE leases SET 
                type_contrat = 'location',
                reference_bail = $1,
                date_fin = $2,
                caution = $3,
                avance = $4,
                loyer_actuel = $5,
                statut = 'actif',
                conditions_particulieres = CONCAT(conditions_particulieres, E'\n[Transformé depuis réservation le ', NOW()::date, ']'),
                updated_at = NOW()
            WHERE id = $6 RETURNING id
        `, [
            newReference,
            date_fin || null,
            caution || reservation.loyer_mensuel || 0,
            avance || 1,
            reservation.loyer_mensuel || reservation.loyer_actuel || 0,
            id
        ]);
        
        if (transformResult.rowCount === 0) {
            await dbClient.query('ROLLBACK');
            return res.status(404).json({ message: 'Erreur transformation, accès refusé lors de la mise à jour.' });
        }

        // Le prospect venu du site devient locataire
        await dbClient.query("UPDATE tenants SET type = 'Locataire' WHERE id = $1 AND type = 'Prospect'", [reservation.tenant_id]);

        // 4. Update lot status to 'occupe' (if it is a lot)
        if (reservation.lot_id) {
            await dbClient.query('UPDATE lots SET statut = $1 WHERE id = $2', ['occupe', reservation.lot_id]);
        }

        await dbClient.query('COMMIT');
        res.json({ 
            message: 'Réservation transformée en bail avec succès',
            reference: newReference 
        });
    } catch (error: any) {
        await dbClient.query('ROLLBACK');
        console.error('Error transforming reservation:', error);
        res.status(500).json({ message: `Erreur interne: ${error.message}` });
    }
});

export default router;
