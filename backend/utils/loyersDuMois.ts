// backend/utils/loyersDuMois.ts
//
// Règle unique : quels baux donnent lieu à un loyer, et combien il reste à payer ce mois-ci.
//
// POURQUOI un fichier partagé : la signature électronique fait passer un bail de 'actif' à
// 'signe', sans retour. Chaque écran filtrait à sa façon, souvent sur 'actif' seul : un bail
// signé disparaissait alors des impayés, des alertes et de la génération des échéances.
// L'assistant IA suit la même règle (services/agent/outils.ts, `loyersDuMois`) : toute
// modification ici doit y être reportée, sinon les deux affichent des montants différents.

/** Bail en vigueur, signé en ligne ou non. */
export const STATUTS_BAIL_EN_VIGUEUR = ['actif', 'signe'] as const;

/** Condition SQL « bail en vigueur ». `alias` : nom de la table leases dans la requête. */
export const bailEnVigueur = (alias: string): string =>
    `${alias}.statut IN (${STATUTS_BAIL_EN_VIGUEUR.map(s => `'${s}'`).join(', ')}) AND ${alias}.deleted_at IS NULL`;

/** En plus : une vente ou une réservation ne donne pas lieu à un loyer mensuel. */
export const bailAvecLoyer = (alias: string): string =>
    `${bailEnVigueur(alias)} AND COALESCE(${alias}.type_contrat, 'location') NOT IN ('vente', 'reservation')`;

const DU_MOIS = (colonne: string, jour: string) =>
    `${colonne} >= date_trunc('month', ${jour}) AND ${colonne} < date_trunc('month', ${jour}) + INTERVAL '1 month'`;

/**
 * Sous-requête : une ligne par bail avec loyer, pour le mois en cours
 * (id, attendu, paye, prefinance, reste, echeance). `filtre` porte sur l'alias `l`.
 *
 * - Attendu : les échéances du mois si elles existent, sinon loyer + charges. Un bail
 *   échelonné n'a que ses échéances : il peut ne rien devoir ce mois-ci.
 * - Payé : ce qui est réglé sur ces échéances, plus les loyers et charges validés du mois qui
 *   ne sont rattachés à aucune échéance (les charges peuvent être encaissées à part). Un paiement rattaché n'est donc jamais compté deux fois.
 * - Préfinancement (mois payés d'avance à l'entrée, leases.avance) : il solde les premiers mois
 *   non payés, dans l'ordre, puis s'épuise. Voir `prefinancementRestant`, même calcul en TypeScript.
 * - Reste : calculé bail par bail et jamais négatif, pour que l'avance d'un locataire ne
 *   masque pas le retard d'un autre.
 *
 * `jour` : expression SQL d'un jour du mois voulu (le mois en cours par défaut), jamais une saisie.
 */
export const loyersDuMoisSql = (filtre: string, jour = 'CURRENT_DATE'): string => `
    SELECT c.id, c.attendu, c.paye, LEAST(c.credit, GREATEST(0, c.attendu - c.paye)) AS prefinance,
           GREATEST(0, c.attendu - c.paye - c.credit) AS reste, c.echeance
    FROM (
        SELECT l.id,
               CASE WHEN e.nb > 0 OR l.type_paiement = 'echelonne' THEN COALESCE(e.total, 0)
                    ELSE COALESCE(l.loyer_actuel, 0) + COALESCE(l.charges_mensuelles, 0) END AS attendu,
               COALESCE(e.paye, 0) + COALESCE(r.paye, 0) AS paye,
               COALESCE(a.credit, 0) AS credit,
               COALESCE(e.premiere, (date_trunc('month', ${jour}) + make_interval(days => LEAST(
                   COALESCE(NULLIF(l.jour_echeance, 0), 5),
                   EXTRACT(DAY FROM date_trunc('month', ${jour}) + INTERVAL '1 month - 1 day')::int
               ) - 1))::date) AS echeance
        FROM leases l
        LEFT JOIN LATERAL (
            SELECT COUNT(*) AS nb, SUM(ps.total_amount) AS total, MIN(ps.due_date) AS premiere,
                   -- 'paid' fait foi même si amount_paid n'a pas été tenu à jour (anciennes échéances).
                   SUM(CASE WHEN ps.status = 'paid' THEN GREATEST(COALESCE(ps.amount_paid, 0), ps.total_amount)
                            ELSE COALESCE(ps.amount_paid, 0) END) AS paye
            FROM payment_schedules ps
            WHERE ps.lease_id = l.id AND ${DU_MOIS('ps.due_date', jour)}
        ) e ON TRUE
        LEFT JOIN LATERAL (
            SELECT SUM(pa.montant) AS paye
            FROM payments pa
            WHERE pa.lease_id = l.id AND pa.schedule_id IS NULL
              AND LOWER(pa.type) IN ('loyer', 'charges') AND pa.statut = 'valide' AND ${DU_MOIS('pa.date_paiement', jour)}
        ) r ON TRUE
        LEFT JOIN LATERAL (
            SELECT GREATEST(0, LEAST(d.mois, d.mois - d.rang + (
                       SELECT COALESCE(SUM(pa.montant), 0) FROM payments pa
                        WHERE pa.lease_id = l.id AND LOWER(pa.type) IN ('loyer', 'charges') AND pa.statut = 'valide'
                          AND pa.date_paiement < date_trunc('month', ${jour})) / d.mensuel)) * d.mensuel AS credit
            FROM (SELECT COALESCE(l.loyer_actuel, 0) + COALESCE(l.charges_mensuelles, 0) AS mensuel,
                         CASE WHEN l.avance < 100 THEN l.avance ELSE l.avance / NULLIF(l.loyer_actuel, 0) END AS mois,
                         (EXTRACT(YEAR FROM ${jour}) - EXTRACT(YEAR FROM l.date_debut)) * 12
                             + EXTRACT(MONTH FROM ${jour}) - EXTRACT(MONTH FROM l.date_debut) AS rang) d
            WHERE l.type_paiement IS DISTINCT FROM 'echelonne' AND d.mois > 0 AND d.mensuel > 0 AND d.rang BETWEEN 0 AND d.mois
        ) a ON TRUE
        WHERE ${bailAvecLoyer('l')}
          AND l.date_debut < date_trunc('month', ${jour}) + INTERVAL '1 month'
          AND ${filtre}
    ) c
`;

/**
 * Part du préfinancement encore disponible au début d'un mois, en FCFA. Même calcul que la
 * sous-requête `a` ci-dessus, pour l'assistant : à modifier ensemble.
 *
 * `avance` : un nombre de mois (écran d'affectation d'un lot) ou un montant (formulaires de bail) ;
 * aucun préfinancement réel n'est inférieur à 100 FCFA, le seuil les distingue sans ambiguïté.
 * `rang` : 0 pour le mois d'entrée. `dejaPaye` : loyers et charges reçus avant ce mois.
 * Rien au-delà de `mois` : une avance saisie AUSSI comme paiement ne masque pas de futurs impayés.
 */
export function prefinancementRestant(b: { loyer: number; charges: number; avance: number }, rang: number, dejaPaye: number): number {
    const mensuel = b.loyer + b.charges;
    const mois = b.avance < 100 ? b.avance : b.loyer > 0 ? b.avance / b.loyer : 0;
    if (!(mois > 0) || mensuel <= 0 || rang < 0 || rang > mois) return 0;
    return Math.max(0, Math.min(mois, mois - rang + dejaPaye / mensuel)) * mensuel;
}

/** « de décembre 2026 », « d'octobre 2026 » : pour les messages lus par le locataire. */
export const deMois = (mois: string): string => (/^[ao]/i.test(mois) ? `d'${mois}` : `de ${mois}`);
