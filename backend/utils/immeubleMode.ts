// backend/utils/immeubleMode.ts
//
// Deux façons de louer un immeuble (migration 070) :
//  - 'lots'   : l'immeuble contient un ou plusieurs lots, chacun loué à un locataire ;
//  - 'entier' : l'immeuble est loué en entier à un seul locataire (entreprise, etc.).
//
// Un immeuble « entier » est porté par UN lot technique (lots.est_immeuble_entier = TRUE)
// créé et maintenu par l'API. Baux, paiements, réservations, états des lieux et tickets
// reposent tous sur lot_id : ils fonctionnent donc sans modification pour un immeuble entier.

export const MODES_LOCATION = ['lots', 'entier'] as const;
export type ModeLocation = typeof MODES_LOCATION[number];

export const isModeLocation = (value: unknown): value is ModeLocation =>
    typeof value === 'string' && (MODES_LOCATION as readonly string[]).includes(value);

// Référence du lot technique : c'est elle qui apparaît dans les baux, quittances et listes.
export const LOT_IMMEUBLE_ENTIER_REF = 'Immeuble entier';

// Baux qui empêchent de supprimer un immeuble entier ou de le repasser en location par lots.
// 'en_attente' = réservation web pas encore traitée.
export const STATUTS_BAIL_EN_COURS = ['actif', 'signe', 'en_attente'] as const;

/** Tableau de chaînes depuis une colonne JSONB/TEXT[] ou une valeur sérialisée. */
export const toStringArray = (value: unknown): string[] => {
    let v = value;
    if (typeof v === 'string') {
        try { v = JSON.parse(v); } catch { return v ? [v as string] : []; }
    }
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
};

/**
 * Photos que le gestionnaire a cochées pour la page publique, limitées aux photos
 * réellement présentes sur l'immeuble (une URL arbitraire n'est jamais publiée),
 * sans doublon et dans l'ordre de la galerie (la photo principale reste en tête).
 */
export const sanitizePhotosPubliques = (selected: unknown, photos: unknown): string[] => {
    const wanted = new Set(toStringArray(selected));
    return [...new Set(toStringArray(photos))].filter(url => wanted.has(url));
};

// ── Détails libres d'un bien (migration 071, colonne lots.details_supplementaires) ──
// Ajoutés par le gestionnaire avec le bouton « + Ajouter un détail » : un nom
// (« Garage », « Entretien ») et une valeur facultative (« 2 places », « inclus »).

export const DETAIL_LABEL_MAX = 60;
export const DETAIL_VALEUR_MAX = 120;
export const DETAILS_MAX = 20;

export interface DetailSupplementaire { label: string; valeur?: string }

/** Un détail reçu du client est-il bien formé (nom non vide, longueurs bornées) ? */
export const isDetailSupplementaire = (value: unknown): boolean => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const { label, valeur } = value as Record<string, unknown>;
    if (typeof label !== 'string') return false;
    const nom = label.trim();
    if (!nom || nom.length > DETAIL_LABEL_MAX) return false;
    return valeur === undefined || valeur === null
        || (typeof valeur === 'string' && valeur.trim().length <= DETAIL_VALEUR_MAX);
};

/**
 * Détails nettoyés pour l'enregistrement ou l'affichage : espaces retirés, lignes vides
 * ou invalides ignorées, doublons de nom (sans tenir compte de la casse) supprimés.
 * Accepte aussi la valeur brute d'une colonne JSONB (déjà lue, ou sérialisée).
 */
export const normalizeDetails = (value: unknown): DetailSupplementaire[] => {
    let v = value;
    if (typeof v === 'string') {
        try { v = JSON.parse(v); } catch { return []; }
    }
    if (!Array.isArray(v)) return [];
    const vus = new Set<string>();
    const out: DetailSupplementaire[] = [];
    for (const item of v) {
        if (!isDetailSupplementaire(item)) continue;
        const label = String((item as any).label).trim();
        const cle = label.toLocaleLowerCase('fr');
        if (vus.has(cle)) continue;
        vus.add(cle);
        const valeur = typeof (item as any).valeur === 'string' ? (item as any).valeur.trim() : '';
        out.push(valeur ? { label, valeur } : { label });
        if (out.length >= DETAILS_MAX) break;
    }
    return out;
};

/** « Garage : 2 places », ou « Entretien » sans valeur : libellé affiché sur la page publique. */
export const detailLabels = (value: unknown): string[] =>
    normalizeDetails(value).map(d => (d.valeur ? `${d.label} : ${d.valeur}` : d.label));
