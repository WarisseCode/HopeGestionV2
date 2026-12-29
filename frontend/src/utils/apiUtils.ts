// frontend/src/utils/apiUtils.ts

import { getToken, refreshAccessToken } from '../api/authApi';

// Verrou pour éviter plusieurs appels /refresh simultanés
let isRefreshing = false;
let redirectionLancee = false;
let refreshQueue: Array<(token: string | null) => void> = [];

// fetch d'origine : apiCall gère lui-même le renouvellement. Avec la version de sessionFetch.ts, installée
// après le chargement de ce fichier, chaque session expirée serait renouvelée deux fois.
const fetchDirect = window.fetch.bind(window);

/** Session terminée : retour à la connexion depuis un espace connecté, à l'accueil ailleurs. */
export function allerConnexion(pageDepart: string): void {
    // L'accueil n'expliquait pas pourquoi on y revenait.
    const cible = /^\/(dashboard|admin)(\/|$)/.test(pageDepart) ? '/login' : '/';
    // Une seule fois : plusieurs appels refusés ensemble rechargeaient la page en série
    if (!redirectionLancee && window.location.pathname !== cible) {
        redirectionLancee = true; // remis à zéro par le chargement de la page
        window.location.href = cible;
    }
}

function processQueue(newToken: string | null) {
    refreshQueue.forEach(resolve => resolve(newToken));
    refreshQueue = [];
}

/**
 * Fonction utilitaire pour effectuer des appels API avec gestion d'erreur détaillée.
 * Tente automatiquement un refresh du token en cas de 401 (token expiré).
 */
export async function apiCall<T>(
    url: string,
    options: RequestInit = {}
): Promise<T> {
    // Page d'où part l'appel : plusieurs appels peuvent échouer ensemble, et le second arriverait
    // quand l'adresse est déjà passée à /login.
    const pageDepart = window.location.pathname;

    const makeRequest = async (token: string | null): Promise<Response> => {
        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            ...(options.headers as Record<string, string>),
        };

        if (token) {
            headers['Authorization'] = `Bearer ${token}`;
        }

        return fetchDirect(url, { ...options, headers });
    };

    try {
        let currentToken = getToken();
        let response = await makeRequest(currentToken);

        // ── Tentative de refresh si 401 ───────────────────────────────────
        if (response.status === 401) {
            if (isRefreshing) {
                // Une autre requête est déjà en train de rafraîchir → on attend
                const newToken = await new Promise<string | null>(resolve => {
                    refreshQueue.push(resolve);
                });

                if (!newToken) throw new Error('Session expirée. Veuillez vous reconnecter.');

                response = await makeRequest(newToken);
            } else {
                isRefreshing = true;
                try {
                    const newToken = await refreshAccessToken();
                    processQueue(newToken);

                    if (!newToken) {
                        allerConnexion(pageDepart);
                        throw new Error('Session expirée. Veuillez vous reconnecter.');
                    }

                    response = await makeRequest(newToken);
                } finally {
                    isRefreshing = false;
                }
            }
        }

        // ── Gestion des erreurs HTTP ──────────────────────────────────────
        if (!response.ok) {
            const errorData = await response.json().catch(() => ({}));
            const parts: string[] = [];
            if (errorData.message) {
                parts.push(errorData.message);
            } else if (Array.isArray(errorData.errors) && errorData.errors[0]?.msg) {
                // Forme express-validator sur les 400 de validation : { errors: [{ msg, path, ... }] },
                // pas de champ `message`. Sans ce repli, ces réponses tombaient dans le message
                // générique "Erreur HTTP 400" plus bas, masquant la raison réelle du rejet.
                parts.push(errorData.errors[0].msg);
            }
            if (errorData.detail)    parts.push(`[Détail: ${errorData.detail}]`);
            if (errorData.errorCode) parts.push(`[Code: ${errorData.errorCode}]`);

            const errorMessage = parts.length > 0
                ? parts.join(' — ')
                : `Erreur HTTP ${response.status}: ${response.statusText}`;

            // Code HTTP exposé (error.status) pour les appelants qui distinguent 409, 400…
            throw Object.assign(new Error(errorMessage), { status: response.status });
        }

        return await response.json();

    } catch (error: any) {
        if (error instanceof TypeError && error.message.includes('fetch')) {
            throw new Error('Impossible de se connecter au serveur. Vérifiez votre connexion internet et réessayez.');
        }
        if (error.message) throw error;
        throw new Error('Une erreur inconnue est survenue.');
    }
}
