// backend/routes/loanRoutes.ts
// ⚠️ RÈGLE ARCHITECTURE : Ne jamais utiliser pool.query() directement dans ce fichier.
// Toutes les requêtes passent par req.dbClient fourni par tenantGuard (RLS actif).
// owner_id vient UNIQUEMENT de resolvedOwnerId — jamais depuis req.params, req.query, ou req.body.

import { Router, Response } from 'express';
import { body, param } from 'express-validator';
import { AuthenticatedRequest, protect } from '../middleware/authMiddleware';
import permissions from '../middleware/permissionMiddleware';
import { tenantGuard } from '../middleware/tenantGuard';
import { validate } from '../middleware/validate';
import { addMonths } from 'date-fns';
// Filtre d'isolation par propriétaire : version unique et testée (utils/ownerScope.ts).
import { getEffectiveOwnerIds } from '../utils/ownerScope';
import { mensualite, tableauAmortissement } from '../utils/amortissement';
import { cache } from '../utils/cache';

const router = Router();

router.use(protect);

// Prêt : montant > 0, taux >= 0, durée >= 1 — entrées du calcul d'amortissement.
const loanCreateRules = [
    body('name').notEmpty().withMessage('Le nom est obligatoire').bail().isString().isLength({ max: 200 }).withMessage('Nom trop long'),
    body('amount').notEmpty().withMessage('Le montant est obligatoire').bail().isFloat({ gt: 0 }).withMessage('Montant invalide (> 0)'),
    body('interest_rate').notEmpty().withMessage("Le taux d'intérêt est obligatoire").bail().isFloat({ min: 0 }).withMessage('Taux invalide'),
    body('duration_months').notEmpty().withMessage('La durée est obligatoire').bail().isInt({ min: 1 }).withMessage('Durée invalide'),
    body('start_date').notEmpty().withMessage('La date de début est obligatoire').bail().isISO8601().withMessage('Date invalide (ISO 8601)'),
    body('building_id').optional({ nullable: true, checkFalsy: true }).isInt({ min: 1 }).withMessage('building_id invalide'),
    body('owner_id').optional({ nullable: true, checkFalsy: true }).isInt({ min: 1 }).withMessage('owner_id invalide'),
    body('day_of_month').optional({ nullable: true }).isInt({ min: 1, max: 31 }).withMessage('Jour du mois invalide (1-31)'),
];

// Date du jour au Bénin (le serveur est en UTC) : un paiement ne peut pas être daté du futur.
const aujourdhui = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Porto-Novo' }).format(new Date());
const dateRule = body('date').optional({ nullable: true }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Date invalide').bail()
    .isISO8601({ strict: true }).withMessage('Date invalide').bail()
    .custom((d: string) => d <= aujourdhui()).withMessage('La date de paiement ne peut pas être dans le futur');

const loanIdRules = [param('id').isInt({ min: 1 }).withMessage('Identifiant invalide')];
const loanCloseRules = [
    ...loanIdRules, dateRule,
    body('interets').optional({ nullable: true }).isFloat({ min: 0, max: 1e12 }).withMessage('Montant des intérêts invalide'),
];
const loanInstallmentRules = [
    param('id').isInt({ min: 1 }).withMessage('Identifiant prêt invalide'),
    param('paymentId').isInt({ min: 1 }).withMessage('Identifiant échéance invalide'),
];

// GET /api/loans - List loans for the active tenant
// [SÉCURITÉ] owner_id depuis resolvedOwnerId — req.query.owner_id supprimé (IDOR)
router.get('/', permissions.canRead('finance'), tenantGuard, async (req: AuthenticatedRequest, res: Response) => {
    const dbClient = (req as any).dbClient;
    const effectiveOwnerIds = getEffectiveOwnerIds(req);
    try {
        if (effectiveOwnerIds.length === 0) return res.json([]);
        const result = await dbClient.query(`
            SELECT l.*,
                   o.name as owner_name,
                   b.nom as building_name,
                   e.*
            FROM loans l
            LEFT JOIN LATERAL (
                SELECT COUNT(*) FILTER (WHERE status = 'paid') as paid_installments,
                       COALESCE(SUM(amount_principal) FILTER (WHERE status = 'paid'), 0) as capital_repaid,
                       COALESCE(SUM(amount_principal) FILTER (WHERE status <> 'paid'), 0) as capital_restant,
                       COALESCE(SUM(amount_interest), 0) as interets_total,
                       COUNT(*) FILTER (WHERE status <> 'paid' AND due_date < CURRENT_DATE) as echeances_en_retard,
                       COALESCE(bool_or(solde_anticipe), FALSE) as solde_anticipe
                FROM loan_payments WHERE loan_id = l.id
            ) e ON TRUE
            LEFT JOIN owners o ON l.owner_id = o.id
            LEFT JOIN buildings b ON l.building_id = b.id
            WHERE l.owner_id = ANY($1::int[])
            ORDER BY l.start_date DESC
        `, [effectiveOwnerIds]);
        res.json(result.rows);
    } catch (error) {
        console.error('Error fetching loans:', error);
        res.status(500).json({ message: 'Erreur serveur' });
    }
});

// GET /api/loans/:id - Details & Schedule
// [SÉCURITÉ] Vérification loans.owner_id = resolvedOwnerId — empêche l'IDOR cross-tenant
router.get('/:id', permissions.canRead('finance'), tenantGuard, async (req: AuthenticatedRequest, res: Response) => {
    const dbClient = (req as any).dbClient;
    const effectiveOwnerIds = getEffectiveOwnerIds(req);
    try {
        const { id } = req.params;
        if (effectiveOwnerIds.length === 0) return res.status(404).json({ message: 'Prêt non trouvé' });

        const loanRes = await dbClient.query(
            'SELECT * FROM loans WHERE id = $1 AND owner_id = ANY($2::int[])',
            [id, effectiveOwnerIds]
        );
        if (loanRes.rows.length === 0) return res.status(404).json({ message: 'Prêt non trouvé' });

        const scheduleRes = await dbClient.query(
            'SELECT * FROM loan_payments WHERE loan_id = $1 ORDER BY due_date ASC, id ASC',
            [id]
        );

        res.json({
            ...loanRes.rows[0],
            schedule: scheduleRes.rows
        });
    } catch (error) {
        console.error('Error fetching loan details:', error);
        res.status(500).json({ message: 'Erreur serveur' });
    }
});

// POST /api/loans - Create loan & generate schedule
// [SÉCURITÉ] owner_id depuis resolvedOwnerId — req.body.owner_id supprimé (IDOR)
router.post('/', permissions.canWrite('finance'), tenantGuard, validate(loanCreateRules), async (req: AuthenticatedRequest, res: Response) => {
    const dbClient = (req as any).dbClient;
    const effectiveOwnerIds = getEffectiveOwnerIds(req);
    const validOwnerIds: number[] = (req as any).validOwnerIds || [];
    try {
        const {
            name, amount, interest_rate, duration_months,
            start_date, building_id, day_of_month
        } = req.body;

        // [SÉCURITÉ/RLS] Déterminer l'owner du prêt. resolvedOwnerId est null pour un gestionnaire
        // multi-propriétaires → écrire owner_id NULL violerait la WITH CHECK (42501).
        // Priorité : owner dérivé de l'immeuble > owner_id du body (validé) > owner unique géré.
        let ownerId: number | null = null;
        if (building_id) {
            const r = await dbClient.query('SELECT owner_id FROM buildings WHERE id = $1', [building_id]);
            if (r.rows.length === 0) {
                return res.status(404).json({ message: 'Immeuble introuvable ou accès refusé' });
            }
            ownerId = r.rows[0].owner_id;
            // Vérifié ici aussi : les règles de la base ne suffisent pas à elles seules (voir utils/ownerScope.ts).
            if (ownerId && (req as any).userRole !== 'admin' && !validOwnerIds.includes(ownerId)) {
                return res.status(404).json({ message: 'Immeuble introuvable ou accès refusé' });
            }
        } else if (req.body.owner_id) {
            const candidate = parseInt(req.body.owner_id, 10);
            if (!validOwnerIds.includes(candidate)) {
                return res.status(403).json({ message: 'Propriétaire non autorisé.' });
            }
            ownerId = candidate;
        } else if (effectiveOwnerIds.length === 1) {
            ownerId = effectiveOwnerIds[0] ?? null;
        }

        if (!ownerId) {
            return res.status(422).json({ message: 'Précisez le propriétaire concerné par ce prêt.' });
        }

        await dbClient.query('BEGIN');
        // Contexte RLS (transaction-local) sur l'owner dérivé pour la WITH CHECK.
        await dbClient.query(`SELECT set_config('app.current_owner_id', $1, true)`, [String(ownerId)]);

        const n = parseInt(duration_months, 10);
        const P = parseFloat(amount);
        const taux = parseFloat(interest_rate);

        // En-tête du prêt
        const insertRes = await dbClient.query(`
            INSERT INTO loans (
                name, amount, interest_rate, duration_months,
                start_date, end_date, monthly_payment, payment_day,
                owner_id, building_id, status
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'active')
            RETURNING *
        `, [
            name, P, taux, n,
            start_date, addMonths(new Date(start_date), n),
            mensualite(P, taux, n), day_of_month || 5,
            ownerId, building_id || null
        ]);

        const loan = insertRes.rows[0];

        // Échéances : même jour chaque mois, la première un mois après le début du prêt.
        for (const [i, ligne] of tableauAmortissement(P, taux, n).entries()) {
            await dbClient.query(`
                INSERT INTO loan_payments (
                    loan_id, due_date, amount_total, amount_principal, amount_interest, status
                ) VALUES ($1, $2, $3, $4, $5, 'pending')
            `, [loan.id, addMonths(new Date(start_date), i + 1), ligne.total, ligne.capital, ligne.interets]);
        }

        await dbClient.query('COMMIT');
        res.status(201).json(loan);

    } catch (error) {
        await dbClient.query('ROLLBACK');
        console.error('Error creating loan:', error);
        res.status(500).json({ message: 'Erreur création prêt' });
    }
});

type Refus = { code: number; message: string };
const refuser = (code: number, message: string): never => { throw { code, message } satisfies Refus; };

/**
 * Écriture sur un prêt du compte : transaction, verrou (deux clics ne se croisent pas) et contexte RLS.
 * [SÉCURITÉ] Le prêt doit appartenir à l'un des propriétaires gérés — anti-IDOR cross-tenant.
 */
const surPret = (action: (db: any, pret: any, req: AuthenticatedRequest) => Promise<object>) =>
    async (req: AuthenticatedRequest, res: Response) => {
        const db = (req as any).dbClient;
        try {
            await db.query('BEGIN');
            const pret = (await db.query(
                'SELECT * FROM loans WHERE id = $1 AND owner_id = ANY($2::int[]) FOR UPDATE',
                [req.params.id, getEffectiveOwnerIds(req)]
            )).rows[0] ?? refuser(404, 'Prêt non trouvé');
            await db.query(`SELECT set_config('app.current_owner_id', $1, true)`, [String(pret.owner_id)]);
            const reponse = await action(db, pret, req);
            await db.query('COMMIT');
            // Les remboursements comptent dans les sorties d'argent du tableau de bord.
            cache.invalidatePrefix('dashboard:');
            res.json(reponse);
        } catch (e) {
            await db.query('ROLLBACK').catch(() => undefined);
            const refus = e as Partial<Refus>;
            if (typeof refus?.code === 'number') return res.status(refus.code).json({ message: refus.message });
            console.error('Error updating loan:', e);
            res.status(500).json({ message: "Le prêt n'a pas pu être mis à jour" });
        }
    };

// PUT /api/loans/:id/close - Remboursement anticipé du solde.
// Une échéance déjà due à cette date garde ses intérêts. Les suivantes ne comptent que leur capital : leurs
// intérêts n'ont jamais couru, et les compter gonflait la déduction du rapport fiscal.
router.put('/:id/close', permissions.canWrite('finance'), tenantGuard, validate(loanCloseRules), surPret(async (db, pret, req) => {
    if (pret.status === 'paid') refuser(400, 'Prêt déjà clôturé');
    const date = req.body.date || aujourdhui();
    const interets = Number(req.body.interets || 0);
    await db.query(`
        UPDATE loan_payments SET status = 'paid', payment_date = $2::date, solde_anticipe = TRUE,
               amount_total = CASE WHEN due_date > $2::date THEN amount_principal ELSE amount_total END,
               amount_interest = CASE WHEN due_date > $2::date THEN 0 ELSE amount_interest END
         WHERE loan_id = $1 AND status <> 'paid'`, [pret.id, date]);
    if (interets > 0) {
        // Intérêts facturés par la banque pour la clôture : portés par la dernière échéance.
        await db.query(`
            UPDATE loan_payments SET amount_interest = amount_interest + $2::numeric, amount_total = amount_total + $2::numeric
             WHERE id = (SELECT id FROM loan_payments WHERE loan_id = $1 AND solde_anticipe ORDER BY due_date DESC, id DESC LIMIT 1)`, [pret.id, interets]);
    }
    await db.query(`UPDATE loans SET status = 'paid' WHERE id = $1`, [pret.id]);
    return { message: 'Prêt clôturé avec succès' };
}));

// PUT /api/loans/:id/reopen - Annule une clôture faite par erreur : les échéances reprennent leurs montants d'origine.
router.put('/:id/reopen', permissions.canWrite('finance'), tenantGuard, validate(loanIdRules), surPret(async (db, pret) => {
    const lignes = (await db.query('SELECT id, solde_anticipe FROM loan_payments WHERE loan_id = $1 ORDER BY due_date, id', [pret.id])).rows;
    if (!lignes.some((l: any) => l.solde_anticipe)) refuser(400, "Ce prêt n'a pas de clôture à annuler.");
    const origine = tableauAmortissement(Number(pret.amount), Number(pret.interest_rate || 0), lignes.length);
    for (const [i, l] of lignes.entries()) {
        if (!l.solde_anticipe) continue;
        await db.query(`
            UPDATE loan_payments SET status = 'pending', payment_date = NULL, solde_anticipe = FALSE,
                   amount_total = $2, amount_principal = $3, amount_interest = $4 WHERE id = $1`,
            [l.id, origine[i]!.total, origine[i]!.capital, origine[i]!.interets]);
    }
    await db.query(`UPDATE loans SET status = 'active' WHERE id = $1`, [pret.id]);
    return { message: 'Clôture annulée' };
}));

const echeance = async (db: any, req: AuthenticatedRequest) => (await db.query(
    'SELECT * FROM loan_payments WHERE id = $1 AND loan_id = $2', [req.params.paymentId, req.params.id]
)).rows[0] ?? refuser(404, 'Échéance non trouvée');

// PUT /api/loans/:id/installment/:paymentId/pay - Échéance payée, à la date donnée (aujourd'hui par défaut)
router.put('/:id/installment/:paymentId/pay', permissions.canWrite('finance'), tenantGuard, validate([...loanInstallmentRules, dateRule]), surPret(async (db, pret, req) => {
    const ligne = await echeance(db, req);
    if (ligne.status === 'paid') refuser(400, 'Échéance déjà payée');
    await db.query(`UPDATE loan_payments SET status = 'paid', payment_date = $2::date WHERE id = $1`, [ligne.id, req.body.date || aujourdhui()]);
    // Dernière échéance payée : le prêt est remboursé.
    await db.query(`UPDATE loans SET status = 'paid' WHERE id = $1
        AND NOT EXISTS (SELECT 1 FROM loan_payments WHERE loan_id = $1 AND status <> 'paid')`, [pret.id]);
    return { message: 'Échéance payée', installment: { ...ligne, status: 'paid' } };
}));

// PUT /api/loans/:id/installment/:paymentId/unpay - Annule un paiement marqué par erreur
router.put('/:id/installment/:paymentId/unpay', permissions.canWrite('finance'), tenantGuard, validate(loanInstallmentRules), surPret(async (db, pret, req) => {
    const ligne = await echeance(db, req);
    if (ligne.status !== 'paid') refuser(400, "Cette échéance n'est pas payée");
    // Ses montants ont été changés par la clôture : seule l'annulation de la clôture les rétablit.
    if (ligne.solde_anticipe) refuser(409, "Cette échéance a été soldée par la clôture du prêt. Annulez d'abord la clôture.");
    await db.query(`UPDATE loan_payments SET status = 'pending', payment_date = NULL WHERE id = $1`, [ligne.id]);
    if (pret.status === 'paid') await db.query(`UPDATE loans SET status = 'active' WHERE id = $1`, [pret.id]);
    return { message: 'Paiement annulé' };
}));

export default router;
