// frontend/src/api/authApi.ts

import { API_URL as BASE_URL } from '../config';
import { apiCall } from '../utils/apiUtils';
import { queryClient } from './queryClient';

interface AuthResponse {
    token: string;
    role: 'gestionnaire' | 'locataire';
    userId: number;
    message: string;
}

interface RegisterResponse {
    message: string;
    userId: number;
    /** false : la vérification email est désactivée, le compte est déjà utilisable */
    requiresVerification?: boolean;
}

/**
 * Tente de connecter l'utilisateur en envoyant les identifiants au backend.
 * Stocke le token et le rôle en cas de succès.
 */
export async function loginUser(email: string, password: string): Promise<AuthResponse> {
    const response = await fetch(`${BASE_URL}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include', // Le navigateur reçoit et stocke le cookie httpOnly refreshToken
        body: JSON.stringify({ email, password }),
    });

    const data = await response.json();

    if (!response.ok) {
        throw new Error(data.message || 'Échec de la connexion. Veuillez vérifier vos identifiants.');
    }

    localStorage.setItem('userToken', data.token);
    localStorage.setItem('userRole', data.role);

    return data;
}

/**
 * Tente d'inscrire un nouvel utilisateur.
 */
export async function registerUser(
    nom: string, 
    prenoms: string, 
    email: string, 
    telephone: string, 
    password: string,
    userType: string,
    invitationCode?: string
): Promise<RegisterResponse> {
    const data = await apiCall<RegisterResponse>(`${BASE_URL}/auth/register`, {
        method: 'POST',
        body: JSON.stringify({ 
            nom, 
            prenoms, 
            email, 
            telephone, 
            password,
            userType,
            invitationCode
        }),
    });
    
    return data;
}

// Fonction pour déconnexion — révoque le refresh token côté serveur et efface le cookie
export const logoutUser = async () => {
    try {
        await fetch(`${BASE_URL}/auth/logout`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include', // Le navigateur envoie le cookie httpOnly au serveur
        });
    } catch (_) {
        // Échec silencieux : la déconnexion locale se fait quoi qu'il arrive
    } finally {
        // Vide toutes les données gardées en mémoire (cache des pages, React Query) avant de
        // quitter : le compte suivant ne doit jamais les voir (voir utils/pageCache.ts).
        queryClient.clear();
        localStorage.removeItem('userToken');
        localStorage.removeItem('userRole');
        window.location.href = '/';
    }
};

// Fonctions pour récupérer les infos
export const getToken = () => localStorage.getItem('userToken');
export const getRole  = () => localStorage.getItem('userRole');

// Renouvelle l'access token via le cookie httpOnly refreshToken (géré par le navigateur)
// Un seul renouvellement à la fois : le cookie change à chaque usage, donc deux demandes
// simultanées feraient échouer la seconde, qui effacerait une session pourtant valable.
let renouvellement: Promise<string | null> | null = null;
export function refreshAccessToken(): Promise<string | null> {
    renouvellement ??= renouvelerUnSeulOnglet().finally(() => { renouvellement = null; });
    return renouvellement;
}

// Même règle entre onglets : le second attend, puis reprend le jeton obtenu par le premier. Sans cela,
// il présentait un cookie déjà utilisé et effaçait la session commune.
async function renouvelerUnSeulOnglet(): Promise<string | null> {
    const avant = getToken();
    if (!navigator.locks) return demanderNouveauJeton(); // navigateurs anciens
    return await navigator.locks.request('hopegestion-session', () => {
        const actuel = getToken();
        return actuel && actuel !== avant ? actuel : demanderNouveauJeton();
    });
}

async function demanderNouveauJeton(): Promise<string | null> {
    try {
        const res = await fetch(`${BASE_URL}/auth/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include', // Le navigateur envoie le cookie httpOnly automatiquement
        });

        if (!res.ok) {
            queryClient.clear(); // session expirée : on oublie aussi les données en mémoire
            localStorage.removeItem('userToken');
            localStorage.removeItem('userRole');
            window.dispatchEvent(new Event('auth-change')); // le menu public repasse en mode visiteur
            return null;
        }

        const data = await res.json();
        localStorage.setItem('userToken', data.token);
        return data.token;
    } catch {
        return null;
    }
}

/**
 * La session enregistrée est-elle encore acceptée par le serveur ? (la renouvelle si besoin)
 * POURQUOI vérifier avant de quitter /login : le tableau de bord renvoie vers /login quand le profil
 * est refusé. Se fier à la seule présence du jeton ferait tourner les deux pages en boucle.
 * N'utilise pas apiCall, qui changerait de page en cas d'échec.
 */
export async function sessionValide(): Promise<boolean> {
    const token = getToken();
    if (!token) return false;
    const profil = (t: string) => fetch(`${BASE_URL}/auth/profile`, { headers: { Authorization: `Bearer ${t}` } });
    try {
        const res = await profil(token);
        if (res.status === 403) {
            // Jeton définitivement refusé (non valide) : on l'oublie, sinon le site public
            // continuerait d'afficher « Mon espace ».
            localStorage.removeItem('userToken');
            localStorage.removeItem('userRole');
            return false;
        }
        if (res.status !== 401) return res.ok;
        const nouveau = await refreshAccessToken();
        return !!nouveau && (await profil(nouveau)).ok;
    } catch {
        return false; // serveur injoignable : on laisse le formulaire de connexion
    }
}

// Interface pour le profil utilisateur
interface UserProfile {
    message: string;
    user: {
        id: number;
        nom: string;
        email: string;
        userType: string;
        role: string;
        isGuest?: boolean;
    };
}

// Fonction pour récupérer le profil de l'utilisateur
export async function getProfile(): Promise<UserProfile> {
    const token = getToken();
    
    if (!token) {
        throw new Error('Aucun token d\'authentification trouve');
    }
    
    const data = await apiCall<UserProfile>(`${BASE_URL}/auth/profile`, {
        method: 'GET',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
        }
    });
    
    return data;
}

export async function updateProfile(data: {
  nom: string;
  prenom: string;
  email: string;
  telephone?: string;
  preferences?: any;
  photo_url?: string;
}): Promise<{ message: string }> {
    const token = getToken();
    if (!token) throw new Error('Non authentifié');
    return apiCall<{ message: string }>(`${BASE_URL}/auth/profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify(data)
    });
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<{ message: string }> {
    const token = getToken();
    if (!token) throw new Error('Non authentifié');
    return apiCall<{ message: string }>(`${BASE_URL}/auth/change-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ currentPassword, newPassword })
    });
}

// Vérifier le code OTP — le cookie httpOnly refreshToken est posé par le serveur
export async function verifyEmail(email: string, otp: string): Promise<AuthResponse> {
    const data = await apiCall<AuthResponse>(`${BASE_URL}/auth/verify-email`, {
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify({ email, otp }),
    });
    if (data.token) localStorage.setItem('userToken', data.token);
    if (data.role) localStorage.setItem('userRole', data.role);
    return data;
}

// Renvoyer le code OTP
export async function resendOtp(email: string): Promise<{ message: string }> {
    const data = await apiCall<{ message: string }>(`${BASE_URL}/auth/resend-otp`, {
        method: 'POST',
        body: JSON.stringify({ email }),
    });
    return data;
}