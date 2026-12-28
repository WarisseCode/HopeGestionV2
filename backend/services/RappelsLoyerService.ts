// backend/services/RappelsLoyerService.ts
//
// Loyers à payer vus par le LOCATAIRE : bandeau de son tableau de bord et rappels automatiques.
// Les montants viennent de utils/loyersDuMois.ts, la règle déjà utilisée par le gestionnaire :
// les deux côtés affichent toujours la même somme.
import { PoolClient } from 'pg';
import pool from '../db/database';
import { bailEnVigueur, deMois, loyersDuMoisSql } from '../utils/loyersDuMois';
import { cache, TTL } from '../utils/cache';

export interface EcheanceLocataire {
    lease_id: number; user_id: number; logement: string; echeance: string; // AAAA-MM-JJ
    montant: number; jours: number; tolerance: number; // jours < 0 : en retard
}
export type Etape = 'avant' | 'jour' | 'retard';

const JOURS_AVANT = 5;
const JOURS_APRES = 3;
// Un rappel manqué (serveur arrêté) est rattrapé pendant 2 jours. Au-delà on n'envoie plus rien :
// sans cette limite, la mise en service aurait écrit d'un coup à tous les retards anciens.
const RATTRAPAGE = 2;

// Compte rattaché par invitation, sinon par e-mail VÉRIFIÉ. Jamais par téléphone : le numéro saisi à
// l'inscription n'est pas contrôlé, n'importe qui pourrait lire les loyers d'un autre.
export const COMPTE_DU_LOCATAIRE = `(u.id = t.user_id OR (t.user_id IS NULL AND u.is_verified = TRUE
    AND u.role = 'locataire' AND LOWER(u.email) = LOWER(t.email)))`;

/**
 * Exécute `fn` avec le contexte d'un propriétaire. Les règles de cloisonnement de la base (posées à la
 * main en production) cachent tout sans lui, et un locataire ou une tâche automatique n'en a pas.
 * Réglage limité à la transaction : il ne reste pas sur la connexion pour la requête suivante.
 */
export async function avecProprietaire<T>(client: PoolClient, ownerId: number, fn: () => Promise<T>): Promise<T> {
    await client.query('BEGIN');
    try {
        await client.query(`SELECT set_config('app.current_owner_id', $1, true)`, [String(ownerId)]);
        const r = await fn();
        await client.query('COMMIT');
        return r;
    } catch (e) {
        await client.query('ROLLBACK');
        throw e;
    }
}
const proprietaires = async (client: PoolClient): Promise<number[]> =>
    (await client.query('SELECT id FROM owners ORDER BY id')).rows.map((r: { id: number }) => r.id);

/** Appelle `fn` pour chaque propriétaire chez qui ce compte a un bail en vigueur. */
export async function pourChaqueBailleur<T>(client: PoolClient, userId: number, fn: (ownerId: number) => Promise<T>): Promise<T[]> {
    const cle = `locataire:bailleurs:${userId}`;
    let ids = cache.get<number[]>(cle);
    if (!ids) {
        ids = [];
        for (const id of await proprietaires(client)) {
            const r = await avecProprietaire(client, id, () => client.query(
                `SELECT 1 FROM leases l JOIN tenants t ON t.id = l.tenant_id JOIN users u ON ${COMPTE_DU_LOCATAIRE}
                  WHERE u.id = $1 AND l.owner_id = $2 AND t.deleted_at IS NULL AND ${bailEnVigueur('l')} LIMIT 1`, [userId, id]));
            if (r.rows.length) ids.push(id);
        }
        // Une liste vide n'est pas gardée : le bail est souvent créé juste après le compte.
        if (ids.length) cache.set(cle, ids, TTL.OWNER_IDS);
    }
    const resultats: T[] = [];
    for (const id of ids) resultats.push(await avecProprietaire(client, id, () => fn(id)));
    return resultats;
}

/** Baux en vigueur du compte chez ce propriétaire. */
export const bauxDuCompteSql = `
    SELECT l.id, l.loyer_actuel, l.date_debut, l.date_fin, lo.ref_lot, b.nom AS nom_immeuble,
           COALESCE(NULLIF(TRIM(o.company_name), ''), NULLIF(CONCAT_WS(' ', o.first_name, o.name), '')) AS bailleur,
           g.nom AS gestionnaire,
           -- Certains écrans enregistrent un nombre de mois, d'autres un montant (même règle que l'avance).
           CASE WHEN l.caution < 100 THEN l.caution * COALESCE(l.loyer_actuel, 0) ELSE l.caution END AS caution
      FROM leases l
      JOIN tenants t ON t.id = l.tenant_id JOIN users u ON ${COMPTE_DU_LOCATAIRE}
      JOIN lots lo ON lo.id = l.lot_id JOIN buildings b ON b.id = lo.building_id
      LEFT JOIN owners o ON o.id = l.owner_id LEFT JOIN users g ON g.id = l.gestionnaire_id
     WHERE u.id = $1 AND l.owner_id = $2 AND t.deleted_at IS NULL AND ${bailEnVigueur('l')}
     ORDER BY l.date_debut DESC`;

// Mois en cours + mois suivant : un loyer dû le 1er doit pouvoir être rappelé 5 jours avant.
// Mois suivant : ce qui a été payé EN TROP ce mois-ci est une avance, on la déduit ; et un bail
// terminé avant l'échéance ne doit rien.
const ECHEANCES_SQL = `
    WITH courant AS (${loyersDuMoisSql('l.owner_id = $1')}),
         suivant AS (${loyersDuMoisSql('l.owner_id = $1', "(CURRENT_DATE + INTERVAL '1 month')")}),
         dus AS (
            SELECT id, reste, echeance, FALSE AS a_venir FROM courant
            UNION ALL
            SELECT s.id, GREATEST(0, s.reste - GREATEST(0, COALESCE(c.paye - c.attendu, 0))), s.echeance, TRUE
              FROM suivant s LEFT JOIN courant c ON c.id = s.id)
    SELECT d.id AS lease_id, u.id AS user_id, CONCAT_WS(', ', lo.ref_lot, b.nom) AS logement, d.a_venir,
           to_char(d.echeance, 'YYYY-MM-DD') AS echeance, d.reste::float AS montant,
           (d.echeance::date - CURRENT_DATE) AS jours, COALESCE(l.tolerance_jours, 0)::int AS tolerance
      FROM dus d
      JOIN leases l ON l.id = d.id
      JOIN tenants t ON t.id = l.tenant_id AND t.deleted_at IS NULL
      JOIN users u ON ${COMPTE_DU_LOCATAIRE}
      JOIN lots lo ON lo.id = l.lot_id
      JOIN buildings b ON b.id = lo.building_id
     WHERE d.reste > 0 AND (NOT d.a_venir OR l.date_fin IS NULL OR l.date_fin >= d.echeance)
       AND ($2::int IS NULL OR u.id = $2)
     ORDER BY d.echeance, d.id`;

/** Loyers restant à payer. `userId` : ceux d'un seul compte. À appeler dans le contexte du propriétaire. */
export const echeances = async (client: PoolClient, ownerId: number, userId: number | null): Promise<(EcheanceLocataire & { a_venir: boolean })[]> =>
    (await client.query(ECHEANCES_SQL, [ownerId, userId])).rows;

/** Ce que le bandeau montre : les loyers du mois et ceux qui approchent ; à défaut, les prochains. */
export function aAfficher<T extends { a_venir: boolean; jours: number }>(liste: T[]): T[] {
    const urgents = liste.filter(e => !e.a_venir || e.jours <= JOURS_AVANT);
    return urgents.length ? urgents : liste;
}

/** Rappel à envoyer aujourd'hui, ou null. Le délai de tolérance du bail repousse le rappel de retard. */
export function etapeDuJour(jours: number, tolerance = 0): Etape | null {
    if (jours >= 1 && jours <= JOURS_AVANT) return 'avant';
    if (jours === 0) return 'jour';
    const seuil = Math.max(JOURS_APRES, tolerance);
    return -jours >= seuil && -jours <= seuil + RATTRAPAGE ? 'retard' : null;
}

export function texteRappel(e: Pick<EcheanceLocataire, 'echeance' | 'montant' | 'logement' | 'jours'>, etape: Etape) {
    const [a, m, j] = e.echeance.split('-');
    const mois = new Date(Number(a), Number(m) - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    const montant = `${Math.round(e.montant).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} FCFA`;
    const quand = {
        avant: `est à payer au plus tard le ${j}/${m}/${a}`,
        jour: "est à payer aujourd'hui",
        retard: `devait être payé le ${j}/${m}/${a}, il y a ${-e.jours} jours`,
    }[etape];
    return {
        titre: { avant: 'Loyer à payer bientôt', jour: "Loyer à payer aujourd'hui", retard: 'Loyer en retard' }[etape],
        // « Si vous avez déjà payé » : un paiement en espèces peut ne pas encore être saisi par l'agence.
        message: `Votre loyer ${deMois(mois)} (${e.logement}) ${quand}. Reste à payer : ${montant}. Si vous avez déjà payé, ne tenez pas compte de ce message.`,
        type: etape === 'retard' ? 'error' : 'warning',
    };
}

/** Tâche quotidienne : une notification par bail, échéance et étape. Renvoie le nombre envoyé. */
export async function envoyerRappelsLoyer(): Promise<number> {
    const client = await pool.connect();
    let envoyes = 0;
    try {
        for (const ownerId of await proprietaires(client)) {
            try {
                envoyes += await avecProprietaire(client, ownerId, async () => {
                    let n = 0;
                    for (const e of await echeances(client, ownerId, null)) {
                        const etape = etapeDuJour(e.jours, e.tolerance);
                        if (!etape) continue;
                        // Registre et notification dans la même transaction : jamais l'un sans l'autre.
                        const nouveau = await client.query(
                            `INSERT INTO rappels_loyer (lease_id, echeance, etape, user_id) VALUES ($1, $2, $3, $4)
                             ON CONFLICT DO NOTHING RETURNING lease_id`, [e.lease_id, e.echeance, etape, e.user_id]);
                        if (!nouveau.rows.length) continue;
                        const t = texteRappel(e, etape);
                        await client.query(
                            'INSERT INTO notifications (user_id, title, message, type, link) VALUES ($1, $2, $3, $4, $5)',
                            [e.user_id, t.titre, t.message, t.type, '/dashboard/locataire']);
                        n++;
                    }
                    return n;
                });
            } catch (e) {
                // Un propriétaire aux données incohérentes ne doit pas priver les autres de leurs rappels.
                console.error(`[RAPPELS] Propriétaire ${ownerId} :`, (e as Error).message);
            }
        }
    } finally {
        client.release();
    }
    return envoyes;
}
