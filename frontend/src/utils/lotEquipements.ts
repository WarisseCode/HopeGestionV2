// frontend/src/utils/lotEquipements.ts
//
// Équipements qu'un gestionnaire peut cocher pour un lot. Même liste, même ordre que
// backend/utils/lotEquipements.ts : le serveur refuse tout code absent de sa liste.
// Pour ajouter un équipement, le déclarer dans les deux fichiers.
export const LOT_EQUIPEMENTS: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'parking',       label: 'Parking' },
  { code: 'securite',      label: 'Sécurité du bâtiment' },
  { code: 'eau_courante',  label: 'Eau courante' },
  { code: 'electricite',   label: 'Électricité' },
  { code: 'meuble',        label: 'Meublé' },
  { code: 'climatisation', label: 'Climatisation' },
];

/** Codes → libellés, dans l'ordre de la liste ; les codes inconnus sont ignorés. */
export const lotEquipementLabels = (codes: readonly string[] | null | undefined): string[] => {
  const present = new Set(codes ?? []);
  return LOT_EQUIPEMENTS.filter(e => present.has(e.code)).map(e => e.label);
};
