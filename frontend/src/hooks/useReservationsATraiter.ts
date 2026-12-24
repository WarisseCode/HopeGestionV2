import { useEffect, useState } from 'react';
import { API_URL } from '../config';
import { apiCall } from '../utils/apiUtils';

const EVENEMENT = 'reservations:a-traiter';
const INTERVALLE_MS = 60_000;

/** La page Réservations connaît déjà le nombre exact : elle met le badge à jour sans attendre. */
export const annoncerReservationsATraiter = (total: number) =>
  window.dispatchEvent(new CustomEvent<number>(EVENEMENT, { detail: total }));

/**
 * Nombre de demandes de réservation en attente, pour le badge du menu (T-152).
 * Relu chaque minute et au retour sur l'onglet ; rien n'est demandé quand l'onglet est caché.
 */
export function useReservationsATraiter(actif: boolean): number {
  const [total, setTotal] = useState(0);

  useEffect(() => {
    if (!actif) return;
    let annule = false;
    // Une annonce reçue pendant une lecture est plus récente qu'elle : la lecture est ignorée
    let version = 0;
    const lire = () => {
      if (document.hidden) return;
      const v = ++version;
      apiCall<{ total: number }>(`${API_URL}/reservations/a-traiter`)
        .then(r => { if (!annule && v === version) setTotal(Number(r.total) || 0); })
        .catch(() => undefined); // un badge absent ne doit jamais gêner le reste
    };
    const recevoir = (e: Event) => { version++; setTotal((e as CustomEvent<number>).detail); };

    lire();
    const minuteur = window.setInterval(lire, INTERVALLE_MS);
    document.addEventListener('visibilitychange', lire);
    window.addEventListener(EVENEMENT, recevoir);
    return () => {
      annule = true;
      window.clearInterval(minuteur);
      document.removeEventListener('visibilitychange', lire);
      window.removeEventListener(EVENEMENT, recevoir);
    };
  }, [actif]);

  return actif ? total : 0;
}
