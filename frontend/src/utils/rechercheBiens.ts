// Recherche de la page « Biens disponibles » (T-153)

/** Minuscules, sans accents : « Résidence » et « residence » se valent. */
export const simplifier = (texte: string) =>
  texte.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const MOTS_VIDES = new Set(['a', 'au', 'aux', 'avec', 'd', 'dans', 'de', 'des', 'du', 'en', 'et', 'l', 'la', 'le', 'les', 'pour', 'sur', 'un', 'une']);

export interface BienCherchable {
  titre?: string; type?: string; description?: string; quartier?: string; ville?: string;
  adresse?: string; immeuble?: string; ref_lot?: string; amenities?: string[];
}

/**
 * Chaque mot tapé doit se trouver quelque part dans la fiche, dans n'importe quel ordre
 * (« cotonou appartement »). Avant, la phrase entière devait figurer telle quelle dans le titre,
 * le quartier ou la ville. Le « s » final est ignoré : « appartements » trouve « Appartement ».
 */
export function correspondRecherche(bien: BienCherchable, recherche: string): boolean {
  const mots = simplifier(recherche).split(/[^a-z0-9]+/).filter(m => m && !MOTS_VIDES.has(m));
  if (mots.length === 0) return true;
  const fiche = simplifier([
    bien.titre, bien.type, bien.description, bien.quartier, bien.ville,
    bien.adresse, bien.immeuble, bien.ref_lot, ...(bien.amenities ?? []),
  ].filter(Boolean).join(' '));
  return mots.every(m => fiche.includes(m.length > 3 ? m.replace(/[sx]$/, '') : m));
}
