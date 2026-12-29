// Renouvelle la session pour TOUS les appels au serveur, pas seulement ceux d'apiCall.
//
// Pourquoi remplacer window.fetch : le jeton dure 15 minutes et environ 150 appels font fetch() directement.
// Après une pause, ils recevaient un 401 et la page restait vide avec « Erreur chargement données ».
// Les corriger un par un laisserait le prochain oubli recréer la panne.
//
// Relancer l'appel est sans danger, même pour un enregistrement : un 401 est renvoyé avant tout traitement.
import { API_URL } from '../config';
import { getToken, refreshAccessToken } from '../api/authApi';
import { allerConnexion } from './apiUtils';

export function installerSessionFetch(): void {
    const origine = window.fetch.bind(window);
    window.fetch = async (entree, options) => {
        const pageDepart = window.location.pathname;
        const reponse = await origine(entree, options);
        if (reponse.status !== 401 || entree instanceof Request || !String(entree).startsWith(API_URL)) return reponse;
        const entetes = new Headers(options?.headers);
        const envoye = entetes.get('Authorization');
        // Sans jeton (connexion, inscription, renouvellement) : le 401 est la vraie réponse.
        if (!envoye?.startsWith('Bearer ')) return reponse;

        // Jeton déjà renouvelé par un autre appel pendant celui-ci : on prend le nouveau.
        const actuel = getToken();
        const jeton = actuel && envoye !== `Bearer ${actuel}` ? actuel : await refreshAccessToken();
        if (!jeton) {
            // Jeton encore présent = serveur injoignable, pas une session terminée : on ne déconnecte pas.
            if (!getToken()) allerConnexion(pageDepart);
            return reponse;
        }
        entetes.set('Authorization', `Bearer ${jeton}`);
        return origine(entree, { ...options, headers: entetes });
    };
}
