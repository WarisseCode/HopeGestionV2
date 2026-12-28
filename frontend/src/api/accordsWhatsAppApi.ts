// Accord des locataires pour recevoir leurs rappels de loyer par WhatsApp.
import { API_URL } from '../config';
import { apiCall } from '../utils/apiUtils';

/** numero_change : l'accord portait sur un ancien numéro, il est à redemander. */
export type EtatAccord = 'aucun' | 'accord' | 'refus' | 'numero_change';
export type Moyen = 'bail' | 'formulaire' | 'message';
export interface LigneAccord { id: number; accord: boolean; telephone: string | null; moyen: Moyen | null; recueilli_le: string; created_at: string; auteur: string | null }
export interface AccordLocataire { etat: EtatAccord; telephone: string | null; historique: LigneAccord[] }

/** Un locataire absent de la réponse n'a ni accord ni refus. */
export const etatsAccords = () => apiCall<{ etats: Record<number, EtatAccord> }>(`${API_URL}/locataires/accords-whatsapp`);
export const accordDuLocataire = (id: number) => apiCall<AccordLocataire>(`${API_URL}/locataires/${id}/accords-whatsapp`);
export const enregistrerAccord = (id: number, saisie: { accord: true; moyen: Moyen; recueilli_le: string; telephone: string } | { accord: false }) =>
  apiCall<{ message: string }>(`${API_URL}/locataires/${id}/accords-whatsapp`, { method: 'POST', body: JSON.stringify(saisie) });
