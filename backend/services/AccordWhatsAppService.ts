// backend/services/AccordWhatsAppService.ts
//
// Accord d'un locataire pour recevoir ses rappels de loyer par WhatsApp.
// WhatsApp et le Code du numérique béninois demandent un accord prouvable et révocable. On garde donc
// un registre jamais réécrit (qui, quand, comment, pour quel numéro) plutôt qu'une case oui/non :
// une erreur se corrige en ajoutant une ligne, la dernière fait foi.
import { PoolClient } from 'pg';
import { normaliserTelephone } from '../utils/reservationPublique';
import { avecProprietaire } from './RappelsLoyerService';

/** Un accord oral ne se prouve pas : il n'est pas proposé. */
export const MOYENS = ['bail', 'formulaire', 'message'] as const;
export type Moyen = typeof MOYENS[number];
export type EtatAccord = 'aucun' | 'accord' | 'refus' | 'numero_change';

interface Derniere { accord: boolean | null; telephone: string | null }

/**
 * L'accord vaut pour un numéro : s'il change, il peut appartenir à quelqu'un d'autre.
 * Un refus vient de la personne : il reste valable quel que soit son numéro.
 */
export function etatAccord(d: Derniere | undefined, telephoneActuel: string | null): EtatAccord {
    if (d?.accord == null) return 'aucun';
    if (!d.accord) return 'refus';
    return d.telephone === normaliserTelephone(telephoneActuel) ? 'accord' : 'numero_change';
}

/** État de chaque locataire ; ceux sans aucune ligne au registre sont omis. */
export async function etatsAccords(client: PoolClient, ownerIds: number[]): Promise<Record<number, EtatAccord>> {
    const etats: Record<number, EtatAccord> = {};
    for (const id of ownerIds) {
        const { rows } = await avecProprietaire(client, id, () => client.query(
            `SELECT DISTINCT ON (t.id) t.id, t.telephone_principal, a.accord, a.telephone
               FROM accords_whatsapp a JOIN tenants t ON t.id = a.tenant_id
              WHERE t.owner_id = $1 AND t.deleted_at IS NULL
              ORDER BY t.id, a.id DESC`, [id]));
        for (const r of rows) etats[r.id] = etatAccord(r, r.telephone_principal);
    }
    return etats;
}

/** Exécute `fn` chez le propriétaire du locataire, ou renvoie null s'il n'est pas accessible au compte. */
async function chezLocataire<T>(client: PoolClient, ownerIds: number[], tenantId: number, fn: (telephone: string | null) => Promise<T>): Promise<T | null> {
    for (const id of ownerIds) {
        const r = await avecProprietaire(client, id, async () => {
            const t = await client.query('SELECT telephone_principal FROM tenants WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL', [tenantId, id]);
            return t.rows.length ? { valeur: await fn(t.rows[0].telephone_principal) } : null;
        });
        if (r) return r.valeur;
    }
    return null;
}

export const lireAccords = (client: PoolClient, ownerIds: number[], tenantId: number) =>
    chezLocataire(client, ownerIds, tenantId, async telephone => {
        const { rows } = await client.query(
            `SELECT a.id, a.accord, a.telephone, a.moyen, to_char(a.recueilli_le, 'YYYY-MM-DD') AS recueilli_le, a.created_at, u.nom AS auteur
               FROM accords_whatsapp a LEFT JOIN users u ON u.id = a.user_id
              WHERE a.tenant_id = $1 ORDER BY a.id DESC LIMIT 50`, [tenantId]);
        return { etat: etatAccord(rows[0], telephone), telephone: normaliserTelephone(telephone), historique: rows };
    });

export type SaisieAccord = { accord: true; moyen: Moyen; recueilli_le: string; telephone: string } | { accord: false };

/**
 * 'numero' : le numéro de la fiche est invalide, ou n'est plus celui que le gestionnaire avait sous
 * les yeux. Un refus s'enregistre toujours : rien ne doit empêcher un locataire de dire non.
 */
export const enregistrerAccord = (client: PoolClient, ownerIds: number[], tenantId: number, userId: number, s: SaisieAccord): Promise<'ok' | 'numero' | null> =>
    chezLocataire(client, ownerIds, tenantId, async brut => {
        const telephone = normaliserTelephone(brut);
        if (s.accord && (!telephone || telephone !== s.telephone)) return 'numero' as const;
        await client.query(
            `INSERT INTO accords_whatsapp (tenant_id, user_id, accord, telephone, moyen, recueilli_le)
             VALUES ($1, $2, $3, $4, $5, COALESCE($6::date, CURRENT_DATE))`,
            [tenantId, userId, s.accord, telephone, s.accord ? s.moyen : null, s.accord ? s.recueilli_le : null]);
        return 'ok' as const;
    });
