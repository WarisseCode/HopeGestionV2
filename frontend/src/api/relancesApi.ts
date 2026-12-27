// Historique des relances d'impayés ouvertes dans WhatsApp depuis l'assistant.
import { API_URL } from '../config';
import { apiCall } from '../utils/apiUtils';

export interface RelanceFaite { id: number; tenant_id: number; periode: string | null; montant: string; created_at: string; auteur: string | null }

/** La dernière relance de chaque locataire. */
export const dernieresRelances = () => apiCall<{ relances: RelanceFaite[] }>(`${API_URL}/locataires/relances`);
export const relancesDuLocataire = (id: number) => apiCall<{ relances: RelanceFaite[] }>(`${API_URL}/locataires/${id}/relances`);
export const enregistrerRelance = (locataireId: number, messageId: number) =>
  apiCall<{ relance: RelanceFaite }>(`${API_URL}/locataires/${locataireId}/relances`, {
    method: 'POST', body: JSON.stringify({ message_id: messageId }),
    keepalive: true, // sur téléphone, WhatsApp passe devant et le navigateur coupe les requêtes en cours
  });
