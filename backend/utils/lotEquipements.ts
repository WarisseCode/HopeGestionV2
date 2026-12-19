// backend/utils/lotEquipements.ts
//
// Équipements qu'un gestionnaire peut cocher pour un lot (colonne lots.equipements, TEXT[]).
// La base ne stocke que les codes ; les libellés servent à l'API publique (« Biens disponibles »).
//
// Avant : l'API publique inventait les équipements à partir du type de bien
// (« Appartement » ⇒ eau courante, électricité, sécurité), sans rapport avec le bien réel.
// Désormais, seul ce que le gestionnaire a coché est affiché.
//
// L'ordre de cette liste est l'ordre d'affichage. Pour ajouter un équipement : l'ajouter ici
// et dans frontend/src/utils/lotEquipements.ts ; aucune migration n'est nécessaire.
export const LOT_EQUIPEMENTS: ReadonlyArray<{ code: string; label: string }> = [
    { code: 'parking',       label: 'Parking' },
    { code: 'securite',      label: 'Sécurité du bâtiment' },
    { code: 'eau_courante',  label: 'Eau courante' },
    { code: 'electricite',   label: 'Électricité' },
    { code: 'meuble',        label: 'Meublé' },
    { code: 'climatisation', label: 'Climatisation' },
];

const CODES = new Set(LOT_EQUIPEMENTS.map(e => e.code));

export const isLotEquipement = (value: unknown): boolean =>
    typeof value === 'string' && CODES.has(value);

/**
 * Ne garde que les codes connus, sans doublon, dans l'ordre de LOT_EQUIPEMENTS.
 * Un code inconnu ne peut pas arriver jusqu'ici par la route (refusé par la validation) ;
 * le filtre protège aussi contre une valeur ancienne restée en base.
 */
export const normalizeLotEquipements = (values: unknown): string[] => {
    if (!Array.isArray(values)) return [];
    const present = new Set(values.filter(isLotEquipement));
    return LOT_EQUIPEMENTS.map(e => e.code).filter(code => present.has(code));
};

/** Codes → libellés, pour l'affichage public. */
export const lotEquipementLabels = (values: unknown): string[] => {
    const present = new Set(normalizeLotEquipements(values));
    return LOT_EQUIPEMENTS.filter(e => present.has(e.code)).map(e => e.label);
};
