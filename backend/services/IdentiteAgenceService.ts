// Identité imprimée sur les quittances d'une agence : nom, coordonnées, couleur, logo facultatif.
// Rattachée au compte principal de l'agence (voir utils/templateAgency.ts) : ses collaborateurs en héritent.
import PDFDocument from 'pdfkit';

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };

export interface IdentiteAgence {
    nom: string; adresse: string | null; ville: string | null; telephone: string | null; email: string | null;
    couleur: string; logo: string | null;
}
export const COULEUR_DEFAUT = '#24435C';
const LOGO_COTE_MAX = 1200;
const CHAMPS = 'nom, adresse, ville, telephone, email, couleur, logo';

/** Compte principal d'un utilisateur `u` créé par `c` : même règle que resolveAgencyUserId. */
const RACINE = `CASE WHEN u.created_by IS NOT NULL AND c.role <> 'admin' AND NOT COALESCE(c.is_super_admin, FALSE) THEN u.created_by ELSE u.id END`;

export async function identiteDuCompte(db: Db, agenceId: number): Promise<IdentiteAgence | null> {
    return (await db.query(`SELECT ${CHAMPS} FROM identites_agence WHERE agency_user_id = $1`, [agenceId])).rows[0] ?? null;
}

/**
 * En-tête à imprimer pour un bien de ce propriétaire. `agenceId` : l'agence qui édite, prioritaire si elle gère
 * ce propriétaire. Sans identité enregistrée : le nom du gestionnaire, sinon celui du propriétaire.
 * Jamais les coordonnées de HopeGestion, qui n'est pas partie au bail.
 */
export async function identitePourProprietaire(db: Db, ownerId: number, agenceId: number | null = null): Promise<IdentiteAgence> {
    const r = await db.query(`
        SELECT i.agency_user_id AS perso, i.nom, i.adresse, i.ville, i.telephone, i.email, i.couleur, i.logo, a.nom AS compte
          FROM (SELECT DISTINCT ${RACINE} AS racine, ou.role = 'gestionnaire' AS gere
                  FROM owner_user ou JOIN users u ON u.id = ou.user_id LEFT JOIN users c ON c.id = u.created_by
                 WHERE ou.owner_id = $1 AND ou.is_active) x
          JOIN users a ON a.id = x.racine
          LEFT JOIN identites_agence i ON i.agency_user_id = x.racine
         WHERE i.agency_user_id IS NOT NULL OR x.gere
         ORDER BY (x.racine = $2::int) IS TRUE DESC, i.agency_user_id IS NULL, x.gere DESC, x.racine LIMIT 1`, [ownerId, agenceId]);
    const l = r.rows[0];
    if (l?.perso) return { nom: l.nom, adresse: l.adresse, ville: l.ville, telephone: l.telephone, email: l.email, couleur: l.couleur, logo: l.logo };
    const vide = { adresse: null, ville: null, telephone: null, email: null, couleur: COULEUR_DEFAUT, logo: null };
    if (l?.compte?.trim()) return { ...vide, nom: l.compte.trim() };
    const o = (await db.query(`SELECT COALESCE(NULLIF(TRIM(company_name), ''), TRIM(CONCAT_WS(' ', first_name, name))) AS nom, address, city, phone
                                 FROM owners WHERE id = $1`, [ownerId])).rows[0];
    return { ...vide, nom: o?.nom || 'Le bailleur', adresse: o?.address || null, ville: o?.city || null, telephone: o?.phone || null };
}

export async function enregistrerIdentite(db: Db, agenceId: number, i: IdentiteAgence): Promise<void> {
    await db.query(`
        INSERT INTO identites_agence (agency_user_id, ${CHAMPS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        ON CONFLICT (agency_user_id) DO UPDATE SET nom = EXCLUDED.nom, adresse = EXCLUDED.adresse, ville = EXCLUDED.ville,
            telephone = EXCLUDED.telephone, email = EXCLUDED.email, couleur = EXCLUDED.couleur, logo = EXCLUDED.logo, updated_at = NOW()`,
        [agenceId, i.nom, i.adresse, i.ville, i.telephone, i.email, i.couleur, i.logo]);
}

export const logoEnBuffer = (logo: string): Buffer => Buffer.from(logo.slice(logo.indexOf(',') + 1), 'base64');

/** Le site convertit toute image en PNG réduit avant l'envoi : seul ce format arrive ici. Message d'erreur, ou null. */
export function erreurLogo(logo: string): string | null {
    const refus = "Ce logo n'a pas pu être lu. Essayez une autre image.";
    if (!/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(logo)) return refus;
    if (logo.length > 1_400_000) return 'Ce logo est trop lourd (1 Mo maximum).';
    const b = logoEnBuffer(logo);
    if (b.length < 33 || b.readUInt32BE(0) !== 0x89504e47) return refus;
    // Dimensions lues dans l'en-tête avant de décoder : un petit fichier peut annoncer une image géante.
    if (b.readUInt32BE(16) > LOGO_COTE_MAX || b.readUInt32BE(20) > LOGO_COTE_MAX) return 'Ce logo est trop grand (1200 pixels maximum).';
    try { (new PDFDocument() as any).openImage(b); return null; } catch { return refus; }
}

/** Assez foncée pour rester lisible sur papier blanc (contraste WCAG de 4,5). */
export function couleurLisible(hex: string): boolean {
    const [r, v, b] = [1, 3, 5].map(i => {
        const x = parseInt(hex.slice(i, i + 2), 16) / 255;
        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 1.05 / (0.2126 * r + 0.7152 * v + 0.0722 * b + 0.05) >= 4.5;
}
