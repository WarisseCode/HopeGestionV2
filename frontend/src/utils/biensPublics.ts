// Outils communs à la liste des biens, à la page d'un bien et à la carte (T-154)
import { useState } from 'react';
import toast from 'react-hot-toast';
import { API_URL } from '../config';

export interface PublicProperty {
  id: string | number;
  originalId?: number;
  isBuilding?: boolean;
  // Immeuble loué en entier : id du bâtiment (l'`id` est celui de son lot technique)
  buildingId?: number;
  // URL de la vidéo choisie par le gestionnaire (immeuble entier uniquement)
  video?: string | null;
  ref_lot: string;
  type: string;
  titre: string;
  description: string;
  surface: number;
  loyer: number;
  // null = non renseigné par le gestionnaire
  caution: number | null;
  avance: number | null;
  /** AAAA-MM-JJ ; null = libre tout de suite */
  disponibleLe: string | null;
  pieces: number;
  chambres: number | null;
  sallesBain: number | null;
  ville: string;
  quartier: string;
  adresse?: string;
  immeuble?: string;
  // null = coordonnées inconnues (avant : coordonnées d'Abidjan par défaut).
  latitude: number | null;
  longitude: number | null;
  image: string | null; // null = aucune photo (API publique)
  photos: string[];
  amenities: string[];
  disponible: boolean;
}

/** Le serveur renvoie les montants et surfaces en texte (« 155000.00 ») */
export const lireBien = (p: PublicProperty): PublicProperty =>
  ({ ...p, loyer: Number(p.loyer) || 0, surface: Number(p.surface) || 0 });

// « Quartier, Ville » sans virgule orpheline quand l'un des deux manque.
export const formatLocation = (p: Pick<PublicProperty, 'quartier' | 'ville'>): string =>
  [p.quartier, p.ville].filter(Boolean).join(', ') || 'Localisation non précisée';

export const formatSurface = (surface: number) => surface.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
export const formatPrice = (price: number) => new Intl.NumberFormat('fr-FR').format(Math.round(price));

export const hasCoords = <T extends Pick<PublicProperty, 'latitude' | 'longitude'>>(p: T): p is T & { latitude: number; longitude: number } =>
  typeof p.latitude === 'number' && typeof p.longitude === 'number';

/** Biens avec photo d'abord ; l'ordre reçu (plus récents en tête) est gardé dans chaque groupe. */
export const photosDAbord = <T extends { image: string | null }>(biens: T[]): T[] =>
  [...biens].sort((a, b) => Number(!!b.image) - Number(!!a.image));

/** Date d'entrée possible si elle est à venir (« 15 janvier 2027 »), sinon null : libre maintenant. */
export function disponibleAPartirDu(p: Pick<PublicProperty, 'disponibleLe'>): string | null {
  if (!p.disponibleLe) return null;
  const [a, m, j] = p.disponibleLe.split('-').map(Number);
  // Date locale : new Date('2027-01-15') est lue en UTC et peut reculer d'un jour
  const date = new Date(a, m - 1, j);
  if (!(date.getTime() > Date.now())) return null;
  return date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** Caution + loyers d'avance ; null si la caution ou le loyer manque (total trompeur). */
export const totalEntree = (p: PublicProperty): number | null =>
  p.caution && p.loyer > 0 ? p.caution + (p.avance ?? 0) * p.loyer : null;

export const cheminBien = (id: string | number) => `/biens-disponibles/${id}`;

// Le lien partagé passe par le serveur : WhatsApp y lit le titre, le prix et la photo, qu'il ne
// peut pas lire sur la page (construite en JavaScript). Le visiteur arrive ensuite sur la page.
export const lienPartage = (id: string | number) =>
  new URL(`${API_URL}/public/bien/${id}`, window.location.origin).href;

export function partagerBien(bien: Pick<PublicProperty, 'id' | 'titre'>) {
  const url = lienPartage(bien.id);
  if (navigator.share) {
    // Refus = le visiteur a fermé le menu de partage : rien à signaler
    navigator.share({ title: bien.titre, text: bien.titre, url }).catch(() => undefined);
  } else if (navigator.clipboard) {
    navigator.clipboard.writeText(url)
      .then(() => toast.success('Lien copié'))
      .catch(() => window.prompt('Copiez ce lien :', url));
  } else {
    window.prompt('Copiez ce lien :', url);
  }
}

const CLE_FAVORIS = 'hopegestion_favorites';

/** Favoris du visiteur, gardés dans son navigateur */
export function useFavoris() {
  const [favorites, setFavorites] = useState<(string | number)[]>(() => {
    try { return JSON.parse(localStorage.getItem(CLE_FAVORIS) || '[]'); }
    catch { return []; }
  });
  const toggleFavorite = (id: string | number) => {
    const next = favorites.includes(id) ? favorites.filter(f => f !== id) : [...favorites, id];
    setFavorites(next);
    localStorage.setItem(CLE_FAVORIS, JSON.stringify(next));
  };
  return { favorites, toggleFavorite };
}
