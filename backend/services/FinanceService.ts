// backend/services/FinanceService.ts
// ⚠️ RÈGLE ARCHITECTURE : Les méthodes qui reçoivent un dbClient (tenantGuard) ne créent
// PAS de nouvelle connexion pool. generateMonthlySchedules est l'exception car il s'exécute
// hors tenantGuard (pas de dbClient disponible dans la route).

import { bailAvecLoyer, loyersDuMoisSql } from '../utils/loyersDuMois';
import { avecProprietaire } from './RappelsLoyerService';
import { lotLouable } from '../utils/lotsLouables';
import pool from '../db/database';
import { PoolClient } from 'pg';
import { receiptService } from './ReceiptService';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface PaymentFilters {
    lease_id?: string | number;
    start_date?: string;
    end_date?: string;
    statut?: string;
    type?: string;
    // Pagination optionnelle -- undefined = comportement actuel (retrocompatible)
    page?: number;
    limit?: number;
}

/** Reponse paginee de getPayments (toujours retournee, meme sans pagination). */
export interface PaymentsPage {
    payments: any[];
    total: number;
    page: number;
    totalPages: number;
}

export interface CreatePaymentData {
    lease_id: number;
    schedule_id?: number;
    amount: number;
    payment_date?: string;
    payment_method?: string;
    reference?: string;
    type?: string;
    description?: string;
    /** Mois payé, « AAAA-MM » : distinct de la date du paiement. */
    periode?: string;
}

// Deux jeux de noms acceptés : ceux du web (FinanceSchedules.tsx → payment_method,
// reference) et ceux des règles de validation de la route (montant, mode_paiement,
// date_paiement). Si les deux sont fournis, les noms français l'emportent.
export interface SchedulePayData {
    payment_method?: string;
    reference?: string;
    montant?: number | string;
    mode_paiement?: string;
    date_paiement?: string;
}

/** Arrondi au centime : évite les écarts flottants sur les comparaisons de montants. */
const toCents = (value: number) => Math.round(value * 100) / 100;

// ── Helpers ───────────────────────────────────────────────────────────────────

const SELECT_PAYMENTS_FIELDS = `
    p.id, p.lease_id, p.schedule_id,
    p.montant as amount, p.date_paiement as payment_date,
    p.mode_paiement as payment_method, p.reference_transaction as reference,
    p.type, p.statut, p.description, p.created_at, p.owner_id, p.quittance_url,
    COALESCE((SELECT ps.due_date FROM payment_schedules ps WHERE ps.id = p.schedule_id), p.periode, p.date_paiement)::text as periode
`;

// ── Service ───────────────────────────────────────────────────────────────────

export class FinanceService {

    // ── Paiements ─────────────────────────────────────────────────────────────

    // effectiveOwnerIds : liste des propriétaires autorisés (resolvedOwnerId unique OU
    // validOwnerIds pour un gestionnaire multi-propriétaires). Filtrer par = ANY(...)
    // évite le bug "owner_id = NULL" qui vidait toute la page pour un compte multi-owner.
    static async getPayments(dbClient: PoolClient, effectiveOwnerIds: number[], filters: PaymentFilters): Promise<PaymentsPage> {
        const params: any[] = [effectiveOwnerIds];
        let paramIndex = 2;

        // Clause FROM + WHERE de base (invariante)
        const baseFrom = `
            FROM payments p
            JOIN leases l ON p.lease_id = l.id
            JOIN tenants t ON l.tenant_id = t.id
            JOIN owners o ON l.owner_id = o.id
            WHERE p.owner_id = ANY($1::int[])`;

        // Filtres dynamiques (meme logique qu avant)
        let whereExtra = '';
        if (filters.lease_id)  { whereExtra += ` AND p.lease_id = $${paramIndex++}`;       params.push(filters.lease_id); }
        if (filters.start_date){ whereExtra += ` AND p.date_paiement >= $${paramIndex++}`; params.push(filters.start_date); }
        if (filters.end_date)  { whereExtra += ` AND p.date_paiement <= $${paramIndex++}`; params.push(filters.end_date); }
        if (filters.statut)    { whereExtra += ` AND p.statut = $${paramIndex++}`;         params.push(filters.statut); }
        if (filters.type)      { whereExtra += ` AND p.type = $${paramIndex++}`;           params.push(filters.type); }

        const selectFields = `SELECT ${SELECT_PAYMENTS_FIELDS},
                l.reference_bail, l.loyer_actuel as loyer_mensuel,
                t.nom as locataire_nom, t.prenoms as locataire_prenoms,
                o.name as proprietaire_nom, o.address as proprietaire_adresse, o.phone as proprietaire_tel`;
        const orderBy = ` ORDER BY p.date_paiement DESC, p.created_at DESC`;

        // Pagination optionnelle
        if (filters.page !== undefined && filters.limit !== undefined) {
            const safeLimit = Math.min(Math.max(1, filters.limit), 200);
            const offset    = (Math.max(1, filters.page) - 1) * safeLimit;

            // COUNT (memes params et filtres, sans ORDER BY ni SELECT lourd)
            const countRes = await dbClient.query(
                `SELECT COUNT(*)${baseFrom}${whereExtra}`,
                [...params]
            );
            const total = parseInt(countRes.rows[0].count, 10);

            // Page demandee
            const pageParams = [...params, safeLimit, offset];
            const dataRes = await dbClient.query(
                `${selectFields}${baseFrom}${whereExtra}${orderBy} LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
                pageParams
            );

            return {
                payments: dataRes.rows,
                total,
                page: filters.page,
                totalPages: Math.ceil(total / safeLimit),
            };
        }

        // Sans pagination -> comportement actuel (retrocompatible)
        const result = await dbClient.query(
            `${selectFields}${baseFrom}${whereExtra}${orderBy}`,
            params
        );
        return { payments: result.rows, total: result.rows.length, page: 1, totalPages: 1 };
    }

    /** Enregistre un paiement et met à jour l'échéance associée si schedule_id fourni. */
    static async createPayment(
        dbClient: PoolClient,
        effectiveOwnerIds: number[],
        data: CreatePaymentData,
        userId: number
    ) {
        await dbClient.query('BEGIN');
        try {
            if (!data.lease_id || !data.amount || data.amount <= 0) {
                throw Object.assign(new Error('Données invalides'), { statusCode: 400 });
            }

            // [SÉCURITÉ] Vérifie l'appartenance du bail à l'un des propriétaires autorisés ET
            // dérive l'owner réel du bail. Pour un gestionnaire multi-owner, resolvedOwnerId est
            // null → on ne peut pas écrire owner_id en dur ; l'owner du bail fait foi.
            const leaseCheck = await dbClient.query(
                'SELECT owner_id FROM leases WHERE id = $1 AND owner_id = ANY($2::int[])',
                [data.lease_id, effectiveOwnerIds]
            );
            if (leaseCheck.rows.length === 0) {
                throw Object.assign(new Error('Bail introuvable pour ce propriétaire'), { statusCode: 404 });
            }
            const ownerId = leaseCheck.rows[0].owner_id;

            // Positionne le contexte RLS sur l'owner du bail (transaction-local) pour que la
            // WITH CHECK de la policy payments accepte l'INSERT même en multi-owner.
            await dbClient.query(`SELECT set_config('app.current_owner_id', $1, true)`, [String(ownerId)]);

            const insertRes = await dbClient.query(`
                INSERT INTO payments (
                    lease_id, schedule_id, montant, date_paiement,
                    mode_paiement, reference_transaction, type, description, created_by, owner_id, periode, loyer_du
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::date, (SELECT loyer_actuel FROM leases WHERE id = $1))
                RETURNING id, lease_id, schedule_id, montant as amount, date_paiement as payment_date,
                          mode_paiement as payment_method, reference_transaction as reference,
                          type, statut, description, created_at
            `, [
                data.lease_id, data.schedule_id, data.amount, data.payment_date || new Date(),
                data.payment_method || 'especes', data.reference, data.type || 'loyer',
                data.description, userId, ownerId, data.periode ? `${data.periode}-01` : null,
            ]);

            const payment = insertRes.rows[0];

            if (data.schedule_id) {
                const schedRes = await dbClient.query(
                    'SELECT * FROM payment_schedules WHERE id = $1',
                    [data.schedule_id]
                );
                const schedule = schedRes.rows[0];
                if (schedule) {
                    const newPaid = parseFloat(schedule.amount_paid || 0) + data.amount;
                    const newStatus = newPaid >= parseFloat(schedule.total_amount)
                        ? 'paid'
                        : newPaid > 0 ? 'partial' : schedule.status;
                    await dbClient.query(
                        'UPDATE payment_schedules SET amount_paid = $1, status = $2 WHERE id = $3',
                        [newPaid, newStatus, data.schedule_id]
                    );
                }
            }

            await dbClient.query('COMMIT');
            return payment;
        } catch (err) {
            await dbClient.query('ROLLBACK');
            throw err;
        }
    }

    // ── Statistiques ──────────────────────────────────────────────────────────

    static async getStats(dbClient: PoolClient, effectiveOwnerIds: number[], month: number, year: number) {
        const [encashedRes, expensesRes, pendingRes, pretsRes] = await Promise.all([
            dbClient.query(`
                SELECT SUM(montant) as total FROM payments
                WHERE owner_id = ANY($1::int[])
                AND EXTRACT(MONTH FROM date_paiement) = $2 AND EXTRACT(YEAR FROM date_paiement) = $3
                AND statut = 'valide'
            `, [effectiveOwnerIds, month, year]),
            dbClient.query(`
                SELECT SUM(amount) as total FROM expenses
                WHERE owner_id = ANY($1::int[])
                AND EXTRACT(MONTH FROM date_expense) = $2 AND EXTRACT(YEAR FROM date_expense) = $3
            `, [effectiveOwnerIds, month, year]),
            dbClient.query(`
                SELECT SUM(ps.total_amount - ps.amount_paid) as total
                FROM payment_schedules ps JOIN leases l ON ps.lease_id = l.id
                WHERE l.owner_id = ANY($1::int[]) AND ps.status IN ('pending', 'partial', 'overdue')
                AND EXTRACT(MONTH FROM ps.due_date) = $2 AND EXTRACT(YEAR FROM ps.due_date) = $3
            `, [effectiveOwnerIds, month, year]),
            dbClient.query(`
                SELECT SUM(lp.amount_total) as total
                FROM loan_payments lp JOIN loans lo ON lo.id = lp.loan_id
                WHERE lo.owner_id = ANY($1::int[]) AND lp.status = 'paid'
                AND EXTRACT(MONTH FROM lp.payment_date) = $2 AND EXTRACT(YEAR FROM lp.payment_date) = $3
            `, [effectiveOwnerIds, month, year]),
        ]);

        const income   = parseFloat(encashedRes.rows[0].total || '0');
        // Remboursements compris (capital et intérêts) : c'est de l'argent sorti. Le site, le mobile et
        // l'assistant gardent ainsi solde = encaissé - dépenses. Le rapport fiscal a son propre calcul.
        const prets    = parseFloat(pretsRes.rows[0].total || '0');
        const expenses = parseFloat(expensesRes.rows[0].total || '0') + prets;
        return {
            encashed_month: income,
            expenses_month: expenses,
            loans_month:    prets,
            net_balance:    income - expenses,
            pending_total:  parseFloat(pendingRes.rows[0].total || '0'),
        };
    }

    static async getMonthlyStats(dbClient: PoolClient, effectiveOwnerIds: number[], months: number) {
        const [revenueRes, expenseRes] = await Promise.all([
            dbClient.query(`
                SELECT EXTRACT(MONTH FROM date_paiement)::int as month,
                       EXTRACT(YEAR FROM date_paiement)::int as year,
                       SUM(montant) as total
                FROM payments
                WHERE owner_id = ANY($1::int[])
                AND date_paiement >= (CURRENT_DATE - INTERVAL '1 month' * $2) AND statut = 'valide'
                GROUP BY year, month ORDER BY year, month
            `, [effectiveOwnerIds, months]),
            dbClient.query(`
                SELECT EXTRACT(MONTH FROM jour)::int as month,
                       EXTRACT(YEAR FROM jour)::int as year,
                       SUM(montant) as total
                FROM (
                    SELECT date_expense AS jour, amount AS montant FROM expenses WHERE owner_id = ANY($1::int[])
                    UNION ALL
                    SELECT lp.payment_date, lp.amount_total FROM loan_payments lp JOIN loans lo ON lo.id = lp.loan_id
                     WHERE lo.owner_id = ANY($1::int[]) AND lp.status = 'paid'
                ) sorties
                WHERE jour >= (CURRENT_DATE - INTERVAL '1 month' * $2)
                GROUP BY year, month ORDER BY year, month
            `, [effectiveOwnerIds, months]),
        ]);

        const monthNames = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Jun', 'Jul', 'Aoû', 'Sep', 'Oct', 'Nov', 'Déc'];
        const now = new Date();

        return Array.from({ length: months }, (_, i) => {
            const d = new Date(now.getFullYear(), now.getMonth() - (months - 1 - i), 1);
            const m = d.getMonth() + 1;
            const y = d.getFullYear();
            const rev = revenueRes.rows.find((r: any) => r.month === m && r.year === y);
            const exp = expenseRes.rows.find((r: any) => r.month === m && r.year === y);
            const revenue  = parseFloat(rev?.total || '0');
            const expenses = parseFloat(exp?.total || '0');
            return { label: `${monthNames[m - 1]} ${y}`, month: m, year: y, revenue, expenses, net: revenue - expenses };
        });
    }

    /**
     * Occupation et recouvrement du mois, pour un immeuble ou pour tout le parc (`buildingId` null).
     * Mêmes règles que le tableau de bord : `lotLouable` pour les lots, `loyersDuMoisSql` pour les loyers.
     * Un propriétaire à la fois : les règles de cloisonnement de la base n'en montrent qu'un, et un compte
     * qui en gère plusieurs ne verrait sinon que les lots disponibles (taux toujours à 0 %).
     */
    static async getOccupationStats(dbClient: PoolClient, effectiveOwnerIds: number[], buildingId: string | null) {
        const lots: any[] = [];
        let attendu = 0, reste = 0, trouve = buildingId === null;
        for (const ownerId of effectiveOwnerIds) {
            await avecProprietaire(dbClient, ownerId, async () => {
                // [SÉCURITÉ] L'immeuble doit appartenir à un propriétaire du compte — anti-IDOR cross-tenant
                if (buildingId !== null) {
                    const b = await dbClient.query('SELECT id FROM buildings WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL', [buildingId, ownerId]);
                    if (b.rows.length === 0) return;
                    trouve = true;
                }
                const params = [ownerId, buildingId];
                lots.push(...(await dbClient.query(`
                    SELECT b.id, b.nom, COUNT(*) AS total,
                           COUNT(*) FILTER (WHERE l.statut = 'occupe') AS occupes,
                           COUNT(*) FILTER (WHERE l.statut = 'reserve') AS reserves,
                           COUNT(*) FILTER (WHERE l.statut = 'disponible') AS vacants,
                           COALESCE(SUM(l.loyer_mensuel) FILTER (WHERE l.statut = 'disponible'), 0) AS loyer_vacant
                    FROM lots l JOIN buildings b ON b.id = l.building_id
                    WHERE ${lotLouable('l')} AND b.deleted_at IS NULL
                      AND l.owner_id = $1 AND ($2::int IS NULL OR l.building_id = $2::int)
                    GROUP BY b.id, b.nom
                `, params)).rows);
                const { rows } = await dbClient.query(`
                    SELECT COALESCE(SUM(m.attendu), 0) AS attendu, COALESCE(SUM(m.reste), 0) AS reste
                    FROM (${loyersDuMoisSql(`l.owner_id = $1
                        AND ($2::int IS NULL OR l.lot_id IN (SELECT id FROM lots WHERE building_id = $2::int))`)}) m
                `, params);
                attendu += parseFloat(rows[0].attendu) || 0;
                reste   += parseFloat(rows[0].reste) || 0;
            });
        }
        if (!trouve) throw Object.assign(new Error('Immeuble introuvable'), { statusCode: 404 });

        const taux = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 100) : 0);
        const immeubles = lots.map((r: any) => ({
            id: r.id as number, nom: r.nom as string, total: Number(r.total), occupes: Number(r.occupes),
            taux: taux(Number(r.occupes), Number(r.total)),
        }));
        const somme = (champ: string) => lots.reduce((t: number, r: any) => t + Number(r[champ]), 0);
        const total = somme('total'), occupes = somme('occupes');

        const now = new Date();

        return {
            building_id: buildingId,
            stats: {
                total_lots: total,
                occupied_lots: occupes,
                reserved_lots: somme('reserves'),
                vacant_lots: somme('vacants'),
                vacant_rent: somme('loyer_vacant'),
                occupancy_rate: taux(occupes, total),
                // Les moins remplis d'abord : c'est là qu'il faut agir.
                buildings: immeubles.sort((a, b) => a.taux - b.taux || (b.total - b.occupes) - (a.total - a.occupes) || a.nom.localeCompare(b.nom)),
                financial_performance: {
                    month: now.getMonth() + 1, year: now.getFullYear(),
                    total_due: attendu,
                    // Réglé = attendu moins le reste : une avance versée à l'entrée couvre donc son mois.
                    total_paid: attendu - reste,
                    total_remaining: reste,
                    collection_efficiency: taux(attendu - reste, attendu),
                },
            },
        };
    }

    /** Retourne les lignes brutes pour export Excel — la route gère le formatage ExcelJS. */
    static async getPaymentsForExport(
        dbClient: PoolClient,
        effectiveOwnerIds: number[],
        startDate?: string,
        endDate?: string
    ) {
        const params: any[] = [effectiveOwnerIds];
        let query = `
            SELECT p.date_paiement, p.montant, p.mode_paiement, p.reference_transaction, p.type, p.statut,
                   l.reference_bail,
                   t.nom as locataire_nom, t.prenoms as locataire_prenoms,
                   o.name as proprietaire_nom, b.nom as immeuble_nom, lo.ref_lot
            FROM payments p
            JOIN leases l ON p.lease_id = l.id
            JOIN tenants t ON l.tenant_id = t.id
            JOIN owners o ON l.owner_id = o.id
            JOIN lots lo ON l.lot_id = lo.id
            JOIN buildings b ON lo.building_id = b.id
            WHERE p.owner_id = ANY($1::int[])
        `;
        if (startDate) { params.push(startDate); query += ` AND p.date_paiement >= $${params.length}`; }
        if (endDate)   { params.push(endDate);   query += ` AND p.date_paiement <= $${params.length}`; }
        query += ` ORDER BY p.date_paiement DESC`;

        const result = await dbClient.query(query, params);
        return result.rows;
    }

    // ── Échéances ─────────────────────────────────────────────────────────────

    static async getSchedules(dbClient: PoolClient, effectiveOwnerIds: number[], month: number, year: number) {
        const result = await dbClient.query(`
            SELECT
                ps.id, ps.lease_id, ps.total_amount, ps.due_date, ps.status, ps.amount_paid,
                ps.description, ps.created_at,
                t.nom as tenant_nom, t.prenoms as tenant_prenoms, t.telephone_principal as tenant_telephone,
                l.reference_bail, l.loyer_actuel, l.charges_mensuelles,
                lo.ref_lot as lot_reference,
                (SELECT p.quittance_url FROM payments p
                 WHERE p.schedule_id = ps.id AND p.statut = 'valide'
                 ORDER BY p.date_paiement DESC, p.created_at DESC LIMIT 1) as quittance_url,
                (SELECT p.id FROM payments p
                 WHERE p.schedule_id = ps.id AND p.statut = 'valide'
                 ORDER BY p.id DESC LIMIT 1) as dernier_paiement_id,
                (SELECT rpt.status FROM rent_payment_transactions rpt
                 WHERE rpt.schedule_id = ps.id ORDER BY rpt.created_at DESC LIMIT 1) as online_payment_status,
                (SELECT rpt.paid_at FROM rent_payment_transactions rpt
                 WHERE rpt.schedule_id = ps.id AND rpt.status = 'approved'
                 ORDER BY rpt.created_at DESC LIMIT 1) as online_paid_at
            FROM payment_schedules ps
            JOIN leases l ON ps.lease_id = l.id
            JOIN tenants t ON l.tenant_id = t.id
            LEFT JOIN lots lo ON l.lot_id = lo.id
            WHERE l.owner_id = ANY($1::int[])
            AND EXTRACT(MONTH FROM ps.due_date) = $2 AND EXTRACT(YEAR FROM ps.due_date) = $3
            ORDER BY ps.due_date ASC, t.nom ASC
        `, [effectiveOwnerIds, month, year]);
        return result.rows;
    }

    /**
     * Encaisse tout ou partie d'une échéance : insère le paiement, met à jour
     * `amount_paid` et le statut, et génère la quittance PDF **uniquement** quand
     * l'échéance est entièrement soldée.
     *
     * Colonnes de statut (`payment_schedules` en a deux, sans migration possible ici) :
     * - `status` (pending/partial/paid) : lu par getSchedules, getStats, RentPaymentService
     *   et la page Échéances du web ;
     * - `statut` (en_attente/partiel/paye) : lu par la page détail du bail du web
     *   (LocationDetails.tsx) ; anciennement écrit aussi par POST /api/paiements (route
     *   supprimée en T-114) : des échéances anciennes peuvent ne porter que ce statut.
     * Cette méthode écrit les deux, et considère l'échéance soldée si l'une OU l'autre le
     * dit, ou si `amount_paid` atteint `total_amount` (seule valeur tenue à jour par toutes
     * les routes d'encaissement).
     */
    static async paySchedule(
        dbClient: PoolClient,
        scheduleId: string,
        effectiveOwnerIds: number[],
        data: SchedulePayData
    ) {
        await dbClient.query('BEGIN');
        try {
            // [SÉCURITÉ] Vérifie que l'échéance appartient à cet owner — empêche l'IDOR cross-tenant.
            // FOR UPDATE OF ps : verrouille la ligne de l'échéance jusqu'au COMMIT/ROLLBACK. Un
            // second encaissement simultané de la même échéance attend ici, puis relit
            // amount_paid à jour (→ 409 si le premier l'a soldée) au lieu d'encaisser deux fois.
            const scheduleRes = await dbClient.query(
                `SELECT ps.*, l.tenant_id, l.owner_id
                 FROM payment_schedules ps JOIN leases l ON ps.lease_id = l.id
                 WHERE ps.id = $1 AND l.owner_id = ANY($2::int[])
                 FOR UPDATE OF ps`,
                [scheduleId, effectiveOwnerIds]
            );
            if (scheduleRes.rows.length === 0) {
                throw Object.assign(new Error('Échéance non trouvée'), { statusCode: 404 });
            }
            const schedule = scheduleRes.rows[0];

            const total = toCents(parseFloat(schedule.total_amount) || 0);
            const dejaPaye = toCents(parseFloat(schedule.amount_paid) || 0);
            const resteDu = toCents(total - dejaPaye);

            if (schedule.status === 'paid' || schedule.statut === 'paye' || resteDu <= 0) {
                throw Object.assign(new Error('Échéance déjà soldée'), { statusCode: 409 });
            }

            // Montant facultatif : reste dû par défaut (comportement attendu par le web, qui
            // n'envoie jamais de montant). Fourni : strictement positif et ≤ reste dû.
            const montantFourni = data.montant !== undefined && data.montant !== null && data.montant !== '';
            const montant = montantFourni ? toCents(Number(data.montant)) : resteDu;
            if (!Number.isFinite(montant) || montant <= 0 || montant > resteDu) {
                throw Object.assign(
                    new Error(`Montant invalide : il doit être supérieur à 0 et au plus égal au reste dû (${resteDu}).`),
                    { statusCode: 400 }
                );
            }

            const nouveauPaye = toCents(dejaPaye + montant);
            const estSoldee = nouveauPaye >= total;

            await dbClient.query(
                // $4 (booléen dédié) plutôt que de réutiliser $2 dans le CASE : un même paramètre
                // employé dans deux contextes de type différents provoque l'erreur 42P08
                // (déjà rencontrée dans paiementRoutes.ts).
                `UPDATE payment_schedules
                 SET amount_paid = $1,
                     status = $2,
                     statut = $3,
                     date_reglement_final = CASE WHEN $4::boolean THEN NOW() ELSE date_reglement_final END
                 WHERE id = $5`,
                [nouveauPaye, estSoldee ? 'paid' : 'partial', estSoldee ? 'paye' : 'partiel', estSoldee, scheduleId]
            );

            // Contexte RLS sur l'owner du bail (transaction-local), comme createPayment : pour un
            // gestionnaire multi-propriétaires, sans lui, la WITH CHECK de la policy payments
            // rejetterait l'INSERT (owner_id ≠ get_current_owner_id()).
            await dbClient.query(`SELECT set_config('app.current_owner_id', $1, true)`, [String(schedule.owner_id)]);

            // statut = 'valide' (et non 'paid') : c'est la valeur reconnue par toutes les
            // lectures de revenus (getStats, getMonthlyStats, lookup quittance) et la convention
            // commune aux paiements en ligne/mobile money. 'paid' reste correct pour
            // payment_schedules.status ci-dessus (l'échéance), mais pas pour payments.statut.
            const paymentRes = await dbClient.query(
                `INSERT INTO payments (
                    lease_id, schedule_id, montant, date_paiement, mode_paiement,
                    reference_transaction, type, statut, owner_id, description
                 )
                 VALUES ($1, $2, $3, $4, $5, $6, 'loyer', 'valide', $7, $8)
                 RETURNING id`,
                [
                    schedule.lease_id, scheduleId, montant,
                    data.date_paiement || new Date(),
                    data.mode_paiement || data.payment_method || 'especes',
                    data.reference || null,
                    schedule.owner_id, schedule.description || 'Paiement loyer',
                ]
            );
            const paymentId = paymentRes.rows[0].id;

            await dbClient.query('COMMIT');

            // Quittance uniquement au solde (après COMMIT, non bloquante pour la réponse) :
            // un acompte n'en produit pas.
            let receiptUrl: string | null = null;
            if (estSoldee) {
                try {
                    receiptUrl = await receiptService.generateReceipt(paymentId, schedule.owner_id);
                } catch (err) {
                    console.error('Error generating receipt:', err);
                }
            }

            return {
                schedule: {
                    ...schedule,
                    amount_paid: nouveauPaye,
                    status: estSoldee ? 'paid' : 'partial',
                    statut: estSoldee ? 'paye' : 'partiel',
                    quittance_url: receiptUrl,
                },
                receiptUrl,
                payment: { id: paymentId, montant },
                reste_du: toCents(total - nouveauPaye),
                soldee: estSoldee,
            };
        } catch (err) {
            await dbClient.query('ROLLBACK');
            throw err;
        }
    }

    // ── Génération des échéances (hors tenantGuard — crée sa propre connexion) ──

    // effectiveOwnerIds OBLIGATOIRE : sans ce filtre, un seul clic "Générer Loyers" balayait
    // TOUS les baux de la base (toutes les agences) → franchissement multi-tenant. On restreint
    // la génération aux propriétaires gérés par l'utilisateur courant.
    static async generateMonthlySchedules(month: number, year: number, effectiveOwnerIds: number[]) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            const startDate = new Date(year, month - 1, 1);
            const endDate   = new Date(year, month, 0);

            const leasesRes = await client.query(`
                SELECT l.id, l.loyer_actuel, l.charges_mensuelles, l.jour_echeance, l.tenant_id
                FROM leases l
                WHERE ${bailAvecLoyer('l')}
                AND l.owner_id = ANY($3::int[])
                AND l.date_debut <= $1 AND (l.date_fin IS NULL OR l.date_fin >= $2)
                -- Bail échelonné dont l'échéancier court encore : ses échéances existent déjà.
                -- En ajouter une par mois (plan trimestriel, par exemple) facturerait deux fois.
                AND NOT (l.type_paiement = 'echelonne' AND EXISTS (
                    SELECT 1 FROM payment_schedules ps WHERE ps.lease_id = l.id AND ps.due_date >= $2))
            `, [endDate, startDate, effectiveOwnerIds]);

            let generatedCount = 0;

            for (const lease of leasesRes.rows) {
                const existingRes = await client.query(`
                    SELECT id FROM payment_schedules
                    WHERE lease_id = $1
                    AND EXTRACT(MONTH FROM due_date) = $2 AND EXTRACT(YEAR FROM due_date) = $3
                `, [lease.id, month, year]);

                if (existingRes.rows.length === 0) {
                    const daysInMonth = endDate.getDate();
                    const day         = Math.min(lease.jour_echeance || 5, daysInMonth);
                    const dueDate     = new Date(year, month - 1, day);
                    const totalAmount = parseFloat(lease.loyer_actuel || 0) + parseFloat(lease.charges_mensuelles || 0);

                    if (totalAmount > 0) {
                        await client.query(`
                            INSERT INTO payment_schedules (lease_id, total_amount, due_date, status, description)
                            VALUES ($1, $2, $3, 'pending', $4)
                        `, [lease.id, totalAmount, dueDate, `Loyer ${month}/${year}`]);
                        generatedCount++;
                    }
                }
            }

            await client.query('COMMIT');
            return { generated: generatedCount, total_active: leasesRes.rows.length };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }
}
