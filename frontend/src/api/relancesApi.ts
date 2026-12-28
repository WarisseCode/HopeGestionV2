// Relances de loyer : historique, et page « Relances » du gestionnaire.
import { API_URL } from '../config';
import { apiCall } from '../utils/apiUtils';

export interface RelanceFaite { id: number; tenant_id: number; periode: string | null; montant: string; canal: 'whatsapp' | 'notification'; created_at: string; auteur: string | null }

/** La dernière relance de chaque locataire. */
export const dernieresRelances = () => apiCall<{ relances: RelanceFaite[] }>(`${API_URL}/locataires/relances`);
export const relancesDuLocataire = (id: number) => apiCall<{ relances: RelanceFaite[] }>(`${API_URL}/locataires/${id}/relances`);
export const enregistrerRelance = (locataireId: number, messageId: number) =>
  apiCall<{ relance: RelanceFaite }>(`${API_URL}/locataires/${locataireId}/relances`, {
    method: 'POST', body: JSON.stringify({ message_id: messageId }),
    keepalive: true, // sur téléphone, WhatsApp passe devant et le navigateur coupe les requêtes en cours
  });

export type TypeRelance = 'retard' | 'proche';
export interface Du { logement: string; mois: string; echeance: string; jours: number; reste: number; attendu: number; precedent: boolean }
export interface LocataireARelancer {
  tenant_id: number; type: TypeRelance; nom: string; telephone: string | null; compte: boolean;
  dus: Du[]; montant: number; jours: number; periode: string; a_verifier: string | null; texte: string; notification: string;
}
export interface BilanRelances { envoyees: number[]; deja: number[]; sans_compte: number[]; plus_du: number[] }
type Cible = Pick<LocataireARelancer, 'tenant_id' | 'type'>;

export const locatairesARelancer = (precedents: boolean) =>
  apiCall<{ relances: LocataireARelancer[] }>(`${API_URL}/relances?precedents=${precedents ? 1 : 0}`);
export const relancer = (canal: 'notifications' | 'whatsapp', cibles: Cible[], precedents: boolean) =>
  apiCall<BilanRelances>(`${API_URL}/relances/${canal}`, {
    method: 'POST', keepalive: true,
    body: JSON.stringify({ precedents, cibles: cibles.map(({ tenant_id, type }) => ({ tenant_id, type })) }),
  });
