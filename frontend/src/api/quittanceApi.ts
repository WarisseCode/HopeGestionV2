// frontend/src/api/quittanceApi.ts
// API des quittances générées manuellement (persistées côté backend).
import { getToken, refreshAccessToken } from './authApi';
import { API_URL } from '../config';
import { apiCall } from '../utils/apiUtils';
import { saveBlob } from '../utils/saveBlob';

/** En-tête imprimé sur les quittances de l'agence. `logo` : image PNG en data URL. */
export interface IdentiteAgence {
    nom: string;
    adresse: string | null;
    ville: string | null;
    telephone: string | null;
    email: string | null;
    couleur: string;
    logo: string | null;
}

export type ModePdf = 'preview' | 'download';

async function chargerPdf(chemin: string, corps?: unknown): Promise<{ blob: Blob; nom: string }> {
    const demander = (token: string | null) => fetch(`${API_URL}/quittances${chemin}`, {
        method: corps ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${token}`, ...(corps ? { 'Content-Type': 'application/json' } : {}) },
        body: corps ? JSON.stringify(corps) : undefined,
    });
    let res = await demander(getToken());
    if (res.status === 401) {
        const nouveau = await refreshAccessToken();
        if (nouveau) res = await demander(nouveau);
    }
    if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        throw new Error(e.message || e.errors?.[0]?.msg || "Le document n'a pas pu être créé");
    }
    const nom = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || 'Quittance.pdf';
    return { blob: await res.blob(), nom };
}

/**
 * Affiche ou télécharge un PDF. L'onglet est ouvert avant l'appel au serveur : ouvert après, le navigateur
 * le prendrait pour une publicité et le bloquerait. S'il est quand même bloqué, le fichier est téléchargé.
 */
async function sortirPdf(mode: ModePdf, chemin: string, corps?: unknown): Promise<void> {
    const onglet = mode === 'preview' ? window.open('', '_blank') : null;
    try {
        const { blob, nom } = await chargerPdf(chemin, corps);
        if (!onglet) return saveBlob(blob, nom);
        const url = URL.createObjectURL(blob);
        onglet.location.href = url;
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
        onglet?.close();
        throw e;
    }
}

export interface ManualQuittance {
    id: number;
    numero: string;
    lease_id?: number;
    locataire_name: string;
    proprietaire_name?: string;
    proprietaire_adresse?: string;
    proprietaire_tel?: string;
    bien: string;
    periode: string;
    montant: number;
    date_emission: string;
    created_at: string;
}

export interface CreateManualQuittanceData {
    lease_id: number;
    locataire: string;
    bien: string;
    periode: string;
    montant: number;
    date_emission: string;
}

export const quittanceApi = {
    pdfPaiement: (paiementId: number, mode: ModePdf) => sortirPdf(mode, `/paiement/${paiementId}/pdf`),
    pdfSaisie: (id: number, mode: ModePdf) => sortirPdf(mode, `/${id}/pdf`),
    voirExemple: (identite: IdentiteAgence) => sortirPdf('preview', '/apercu', identite),
    identite: () => apiCall<IdentiteAgence & { modifiable: boolean }>(`${API_URL}/quittances/identite`),
    enregistrerIdentite: (identite: IdentiteAgence) =>
        apiCall<{ message: string }>(`${API_URL}/quittances/identite`, { method: 'PUT', body: JSON.stringify(identite) }),

    list: async (): Promise<ManualQuittance[]> => {
        const token = getToken();
        const res = await fetch(`${API_URL}/quittances`, { headers: { 'Authorization': `Bearer ${token}` } });
        if (!res.ok) throw new Error('Erreur chargement des quittances manuelles');
        return await res.json();
    },

    create: async (data: CreateManualQuittanceData): Promise<ManualQuittance> => {
        const token = getToken();
        const res = await fetch(`${API_URL}/quittances`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(data),
        });
        if (!res.ok) throw new Error((await res.json()).message || 'Erreur enregistrement de la quittance');
        return await res.json();
    },
};

export default quittanceApi;
