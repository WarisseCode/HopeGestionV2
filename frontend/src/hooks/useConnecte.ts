import { useSyncExternalStore } from 'react';
import { getToken } from '../api/authApi';

// « storage » : connexion ou déconnexion faite dans un autre onglet.
// « auth-change » : émis par l'application dans cet onglet.
const abonner = (prevenir: () => void) => {
  window.addEventListener('storage', prevenir);
  window.addEventListener('auth-change', prevenir);
  return () => {
    window.removeEventListener('storage', prevenir);
    window.removeEventListener('auth-change', prevenir);
  };
};

/**
 * Une session est-elle enregistrée sur cet appareil ? Sert seulement à choisir quel bouton afficher
 * sur le site public : aucun appel au serveur (page d'accueil aussi rapide qu'avant) et aucune
 * valeur de sécurité. Une session expirée est détectée à l'ouverture du tableau de bord.
 */
export const useConnecte = (): boolean => useSyncExternalStore(abonner, () => !!getToken());
