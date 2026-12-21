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
export async function refreshAccessToken(): Promise<string | null> {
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
            return null;
        }

        const data = await res.json();
        localStorage.setItem('userToken', data.token);
        return data.token;
    } catch {
        return null;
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