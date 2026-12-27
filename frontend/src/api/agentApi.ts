import { API_URL } from '../config';
import { apiCall } from '../utils/apiUtils';

export interface LigneCarte { titre: string; detail?: string; valeur?: string; ton?: 'alerte' | 'ok' | 'neutre'; lien?: string }
export interface MessageRelance { locataire_id: number; nom: string; detail: string; montant: string; telephone: string | null; texte: string }
export interface Carte {
  titre: string; resume?: { label: string; valeur: string }[]; lignes: LigneCarte[]; autres?: number; lien?: string;
  /** Relances d'impayés à relire (outil preparer_relances) et moment de leur préparation. */
  messages?: MessageRelance[]; prepare_le?: string;
}
export interface MessageAgent {
  id: number;
  role: 'user' | 'assistant';
  contenu: string;
  cartes: Carte[];
  statut: 'ok' | 'refusee' | 'erreur';
  avis: 1 | -1 | null;
  created_at: string;
}
export interface EtatAgent { actif: boolean; limite?: number; restants?: number }

const URL_AGENT = `${API_URL}/agent`;

export const getEtatAgent = () => apiCall<EtatAgent>(`${URL_AGENT}/etat`);
export const getConversation = () =>
  apiCall<{ conversationId: number | null; messages: MessageAgent[] }>(`${URL_AGENT}/conversation`);
export const envoyerQuestion = (message: string, conversationId: number | null) =>
  apiCall<{ conversationId: number; message: MessageAgent; restants: number }>(`${URL_AGENT}/messages`, {
    method: 'POST', body: JSON.stringify({ message, conversationId }),
  });
export const donnerAvis = (id: number, avis: 1 | -1) =>
  apiCall<{ message: string }>(`${URL_AGENT}/messages/${id}/avis`, { method: 'PUT', body: JSON.stringify({ avis }) });
