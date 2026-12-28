// backend/services/RelancesService.ts
//
// Page « Relances » du gestionnaire : qui est en retard, qui doit payer bientôt, et le message prêt.
// Montants et textes viennent d'ici, jamais du navigateur : ce qu'un locataire reçoit ne peut pas
// être différent de ce que la base contient au moment de l'envoi.
import { PoolClient } from 'pg';
import { deMois, loyersDuMoisSql } from '../utils/loyersDuMois';
import { normaliserTelephone } from '../utils/reservationPublique';
import { avecProprietaire, COMPTE_DU_LOCATAIRE } from './RappelsLoyerService';

export type TypeRelance = 'retard' | 'proche';
export type Canal = 'whatsapp' | 'notification';

/** Un mois d'un bail. n : 0 = mois en cours, négatif = mois précédent, 1 = mois suivant. */
export interface LigneMois {
    n: number; lease_id: number; attendu: number; paye: number; echeance: string; jours: number;
    /** Mois payé d'avance à l'entrée, ou échéance antérieure au début du bail. */
    couvert: boolean;
    /** Antérieur à l'enregistrement du bail : ses paiements n'ont pas pu être saisis. */
    inconnu: boolean;
    hors_bail: boolean;
    tenant_id: number; user_id: number | null; nom: string; telephone: string | null; logement: string; charges: boolean;
}
export interface Du { logement: string; mois: string; echeance: string; jours: number; reste: number; attendu: number; precedent: boolean }
export interface Relance {
    tenant_id: number; type: TypeRelance; nom: string; telephone: string | null; compte: boolean;
    dus: Du[]; montant: number; jours: number; periode: string;
    /** Raison de vérifier avant d'écrire : la ligne n'est alors pas cochée d'office. */
    a_verifier: string | null;
    texte: string; notification: string;
}
type Interne = Relance & { user_id: number | null };

const JOURS_PROCHE = 7;
const MOIS_EN_ARRIERE = 12;

// La règle de calcul reste loyersDuMoisSql, appliquée à chaque mois : aucune seconde formule.
const SITUATION_SQL = `
    WITH mois AS (SELECT n, (date_trunc('month', CURRENT_DATE) + make_interval(months => n))::date AS jour
                    FROM generate_series(-${MOIS_EN_ARRIERE}, 1) n),
         dus AS (SELECT m.n, m.jour, c.* FROM mois m CROSS JOIN LATERAL (${loyersDuMoisSql('l.owner_id = $1', 'm.jour')}) c)
    SELECT d.n, d.id AS lease_id, d.attendu::float AS attendu, d.paye::float AS paye,
           to_char(d.echeance, 'YYYY-MM-DD') AS echeance, (d.echeance::date - CURRENT_DATE) AS jours,
           -- Préfinancement : un nombre de mois sur certains écrans, un montant sur d'autres.
           (d.echeance::date < l.date_debut OR
            (EXTRACT(YEAR FROM d.jour) - EXTRACT(YEAR FROM l.date_debut)) * 12
              + EXTRACT(MONTH FROM d.jour) - EXTRACT(MONTH FROM l.date_debut)
            < COALESCE(CASE WHEN l.avance < 100 THEN l.avance ELSE ROUND(l.avance / NULLIF(l.loyer_actuel, 0)) END, 0)) AS couvert,
           d.jour < date_trunc('month', COALESCE(l.created_at, l.date_debut)) AS inconnu,
           (l.date_fin IS NOT NULL AND d.echeance::date > l.date_fin) AS hors_bail,
           t.id AS tenant_id, u.id AS user_id, TRIM(CONCAT_WS(' ', t.prenoms, t.nom)) AS nom, t.telephone_principal AS telephone,
           CONCAT_WS(', ', lo.ref_lot, b.nom) AS logement, COALESCE(l.charges_mensuelles, 0) > 0 AS charges
      FROM dus d
      JOIN leases l ON l.id = d.id
      JOIN tenants t ON t.id = l.tenant_id AND t.deleted_at IS NULL
      LEFT JOIN lots lo ON lo.id = l.lot_id
      LEFT JOIN buildings b ON b.id = lo.building_id
      LEFT JOIN LATERAL (SELECT u.id FROM users u WHERE ${COMPTE_DU_LOCATAIRE} ORDER BY u.id LIMIT 1) u ON TRUE
     ORDER BY d.id, d.n`;

const fcfa = (n: number) => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} FCFA`;
const dateFr = (iso: string) => iso.split('-').reverse().join('/');
const nomMois = (iso: string) => {
    const [a, m] = iso.split('-').map(Number);
    return new Date(a!, m! - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
};
// « novembre 2026 à janvier 2027 » : 30 caractères au plus, la taille de relances.periode.
const nomPeriode = (dus: Du[]) => {
    const e = dus.map(d => d.echeance.slice(0, 7)).sort();
    const [a, b] = [nomMois(e[0]!), nomMois(e[e.length - 1]!)];
    return a === b ? a : a.slice(-4) === b.slice(-4) ? `${a.slice(0, -5)} à ${b}` : `${a} à ${b}`;
};

function rediger(r: Pick<Relance, 'type' | 'nom' | 'dus' | 'montant'>, charges: boolean, signature: string) {
    const compris = charges ? ', charges comprises' : '';
    const lignes = r.dus.map(d => `- ${d.logement ? `${d.logement} : ` : ''}loyer ${deMois(d.mois)}, ${fcfa(d.reste)}, échéance du ${dateFr(d.echeance)}${d.reste < d.attendu ? ` (${fcfa(d.attendu - d.reste)} déjà reçus sur ${fcfa(d.attendu)})` : ''}`);
    const retard = r.type === 'retard';
    const texte = [
        `Bonjour ${r.nom},`, '',
        retard ? `Sauf erreur de notre part, il reste à payer pour votre location${compris} :`
            : `Nous vous rappelons que votre prochain loyer${compris} arrive à échéance :`,
        ...lignes, ...(r.dus.length > 1 ? [`Total : ${fcfa(r.montant)}`] : []), '',
        `Merci de régler ce montant ${retard ? 'dès que possible' : "au plus tard à la date d'échéance"}. Si vous avez déjà payé, envoyez-nous la preuve de paiement.`, '',
        'Cordialement,', ...(signature ? [signature] : []),
    ].join('\n');
    const logements = [...new Set(r.dus.map(d => d.logement))].join(' ; ');
    const notification = `${retard ? `Loyer ${deMois(nomPeriode(r.dus))} non réglé` : `Votre loyer ${deMois(nomPeriode(r.dus))} est à payer au plus tard le ${dateFr(r.dus[0]!.echeance)}`} (${logements}). Reste à payer : ${fcfa(r.montant)}. Si vous avez déjà payé, contactez votre gestionnaire.`;
    return { texte, notification };
}

/** Une ligne par locataire et par liste. `precedents` : réclamer aussi les mois d'avant. */
export function calculerRelances(lignes: LigneMois[], precedents: boolean, signature: string): Interne[] {
    const baux = new Map<number, LigneMois[]>();
    for (const l of lignes) baux.set(l.lease_id, [...(baux.get(l.lease_id) ?? []), l]);
    const groupes = new Map<string, { type: TypeRelance; l: LigneMois; dus: Du[]; charges: boolean; raisons: string[] }>();
    const ajouter = (type: TypeRelance, l: LigneMois, dus: Du[], raison: string | null) => {
        if (!dus.length) return;
        const cle = `${l.tenant_id}:${type}`;
        const g = groupes.get(cle) ?? { type, l, dus: [], charges: false, raisons: [] };
        g.dus.push(...dus); g.charges ||= l.charges;
        if (raison && !g.raisons.includes(raison)) g.raisons.push(raison);
        groupes.set(cle, g);
    };
    const du = (l: LigneMois, reste: number): Du => ({
        logement: l.logement, mois: nomMois(l.echeance), echeance: l.echeance, jours: l.jours, reste, attendu: l.attendu, precedent: l.n < 0,
    });

    for (const mois of baux.values()) {
        const courant = mois.find(m => m.n === 0), suivant = mois.find(m => m.n === 1);
        const avant = mois.filter(m => m.n < 0 && !m.couvert && !m.inconnu && !m.hors_bail).sort((a, b) => a.n - b.n);

        // Mois précédents : on compare les totaux. Un loyer de novembre payé en décembre compte sur
        // décembre ; mois par mois, novembre semblerait impayé alors que tout est réglé.
        const tropCourant = Math.max(0, (courant?.paye ?? 0) - (courant?.attendu ?? 0));
        let cagnotte = avant.reduce((s, m) => s + m.paye, 0) + tropCourant;
        const impayes: Du[] = [];
        for (const m of avant) { // le paiement solde d'abord le mois le plus ancien
            const pris = Math.min(cagnotte, m.attendu);
            cagnotte -= pris;
            if (m.attendu - pris > 0) impayes.push(du(m, m.attendu - pris));
        }

        const doute = (m: LigneMois) => m.couvert ? 'Loyer peut-être déjà couvert par le préfinancement du bail'
            // Ce surplus n'est pas déduit d'office : les autres écrans affichent le mois comme dû.
            : cagnotte > 0 && m.n === 0 ? `${fcfa(cagnotte)} reçus en trop les mois précédents` : null;
        const resteCourant = courant ? Math.max(0, courant.attendu - courant.paye) : 0;
        const enRetard = !!courant && resteCourant > 0 && courant.jours < 0;
        const dus = [...(precedents ? impayes : []), ...(enRetard ? [du(courant!, resteCourant)] : [])];
        if (dus.length) ajouter('retard', mois[0]!, dus, enRetard ? doute(courant!) : null);

        if (courant && resteCourant > 0 && courant.jours >= 0 && courant.jours <= JOURS_PROCHE) ajouter('proche', courant, [du(courant, resteCourant)], doute(courant));
        if (suivant && !suivant.hors_bail && suivant.jours <= JOURS_PROCHE) {
            // Un trop-perçu a déjà soldé les mois précédents : seul ce qu'il en reste est une avance.
            const reste = Math.max(0, suivant.attendu - suivant.paye - Math.min(cagnotte, tropCourant));
            if (reste > 0) ajouter('proche', suivant, [du(suivant, reste)], doute(suivant));
        }
    }

    return [...groupes.values()].map(({ type, l, dus, charges, raisons }) => {
        dus.sort((a, b) => a.echeance.localeCompare(b.echeance));
        const base = { tenant_id: l.tenant_id, type, nom: l.nom, dus, montant: dus.reduce((s, d) => s + d.reste, 0) };
        return {
            ...base, user_id: l.user_id, compte: l.user_id != null, telephone: normaliserTelephone(l.telephone),
            jours: Math.min(...dus.map(d => d.jours)), periode: nomPeriode(dus), a_verifier: raisons.join('. ') || null,
            ...rediger(base, charges, signature),
        };
    }).sort((a, b) => a.jours - b.jours || b.montant - a.montant);
}

const situation = async (client: PoolClient, ownerId: number, precedents: boolean, signature: string) =>
    calculerRelances((await client.query(SITUATION_SQL, [ownerId])).rows, precedents, signature);

const signatureDe = async (client: PoolClient, userId: number): Promise<string> =>
    (await client.query('SELECT nom FROM users WHERE id = $1', [userId])).rows[0]?.nom?.trim() ?? '';

export async function listerRelances(client: PoolClient, ownerIds: number[], userId: number, precedents: boolean): Promise<Relance[]> {
    const signature = await signatureDe(client, userId);
    const tout: Interne[] = [];
    for (const id of ownerIds) tout.push(...await avecProprietaire(client, id, () => situation(client, id, precedents, signature)));
    return tout.sort((a, b) => a.jours - b.jours || b.montant - a.montant).map(({ user_id: _compte, ...r }) => r);
}

export interface Cible { tenant_id: number; type: TypeRelance }
export interface Bilan { envoyees: number[]; deja: number[]; sans_compte: number[]; plus_du: number[] }

/**
 * Notifie les locataires choisis et l'inscrit à l'historique (WhatsApp : inscription seule, le message
 * part du téléphone du gestionnaire). Tout est recalculé ici : un loyer payé entre-temps n'est pas réclamé.
 */
export async function relancer(client: PoolClient, ownerIds: number[], userId: number, cibles: Cible[], precedents: boolean, canal: Canal): Promise<Bilan> {
    const signature = await signatureDe(client, userId);
    const voulues = new Set(cibles.map(c => `${c.tenant_id}:${c.type}`));
    const vues = new Set<string>();
    const bilan: Bilan = { envoyees: [], deja: [], sans_compte: [], plus_du: [] };
    for (const id of ownerIds) {
        const r = await avecProprietaire(client, id, async () => {
            const partiel: Omit<Bilan, 'plus_du'> & { vues: string[] } = { envoyees: [], deja: [], sans_compte: [], vues: [] };
            // Deux clics ou deux collègues en même temps : le second attend, puis voit l'envoi du premier.
            await client.query(`SELECT pg_advisory_xact_lock(hashtext('relances'), $1)`, [id]);
            for (const x of await situation(client, id, precedents, signature)) {
                const cle = `${x.tenant_id}:${x.type}`;
                if (!voulues.has(cle)) continue;
                partiel.vues.push(cle);
                if (canal === 'notification' && x.user_id == null) { partiel.sans_compte.push(x.tenant_id); continue; }
                const nouvelle = await client.query(
                    `INSERT INTO relances (tenant_id, user_id, periode, montant, canal)
                     SELECT $1::int, $2::int, $3::varchar, $4::numeric, $5::varchar
                      WHERE NOT EXISTS (SELECT 1 FROM relances WHERE tenant_id = $1 AND canal = $5 AND periode = $3 AND montant = $4 AND message_id IS NULL
                                           AND created_at >= date_trunc('day', NOW()))
                     RETURNING id`, [x.tenant_id, userId, x.periode, x.montant, canal]);
                if (!nouvelle.rows.length) { partiel.deja.push(x.tenant_id); continue; }
                if (canal === 'notification') {
                    await client.query('INSERT INTO notifications (user_id, title, message, type, link) VALUES ($1, $2, $3, $4, $5)',
                        [x.user_id, x.type === 'retard' ? 'Rappel : loyer non réglé' : 'Rappel : loyer à payer bientôt', x.notification,
                            x.type === 'retard' ? 'error' : 'warning', '/dashboard/locataire']);
                }
                partiel.envoyees.push(x.tenant_id);
            }
            return partiel;
        });
        bilan.envoyees.push(...r.envoyees); bilan.deja.push(...r.deja); bilan.sans_compte.push(...r.sans_compte);
        r.vues.forEach(v => vues.add(v));
    }
    bilan.plus_du = cibles.filter(c => !vues.has(`${c.tenant_id}:${c.type}`)).map(c => c.tenant_id);
    return bilan;
}
