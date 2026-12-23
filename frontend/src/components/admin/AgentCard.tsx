// Assistant IA des gestionnaires : interrupteur, plafonds et mesures d'usage.
//
// POURQUOI des plafonds modifiables ici : la phase d'essai se fait avec tous les gestionnaires ;
// il faut pouvoir réduire ou couper l'usage tout de suite, sans nouvelle mise en ligne.
import React, { useCallback, useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import toast from 'react-hot-toast';
import { API_URL } from '../../config';
import { apiCall } from '../../utils/apiUtils';

interface EtatAdmin {
  actif: boolean; messagesJour: number; jetonsMois: number; cleConfiguree: boolean; modele: string; fournisseur: string; jetonsUtilises: number;
  mesures: { reponses: number; gestionnaires: number; refusees: number; erreurs: number; utiles: number; inutiles: number; duree_s: number | null };
}
const nb = (n: number) => n.toLocaleString('fr-FR');

const AgentCard: React.FC = () => {
  const [etat, setEtat] = useState<EtatAdmin | null>(null);
  const [echec, setEchec] = useState(false);
  const [jour, setJour] = useState('');
  const [mois, setMois] = useState('');
  const [envoi, setEnvoi] = useState(false);

  const charger = useCallback(async () => {
    setEchec(false);
    try {
      const e = await apiCall<EtatAdmin>(`${API_URL}/admin/agent`);
      setEtat(e); setJour(String(e.messagesJour)); setMois(String(e.jetonsMois));
    } catch { setEchec(true); }
  }, []);
  useEffect(() => { charger(); }, [charger]);

  const enregistrer = async (settings: Record<string, string>, succes: string) => {
    setEnvoi(true);
    try {
      await apiCall(`${API_URL}/admin/settings`, { method: 'PUT', body: JSON.stringify({ settings }) });
      toast.success(succes);
      await charger();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Le réglage n'a pas pu être enregistré.");
    } finally { setEnvoi(false); }
  };

  const m = etat?.mesures;
  return (
    <section className="bg-base-100 rounded-2xl p-6 shadow-sm border border-base-200">
      <h3 className="font-bold text-lg flex items-center gap-2 mb-5"><Sparkles size={18} className="text-primary" /> Assistant IA des gestionnaires</h3>
      {echec && (
        <div role="alert" className="text-sm">
          <p className="text-error mb-3">L'état de l'assistant n'a pas pu être chargé.</p>
          <button onClick={charger} className="btn btn-sm btn-outline">Réessayer</button>
        </div>
      )}
      {!etat && !echec && <div className="h-40 rounded-xl bg-base-200 animate-pulse" />}
      {etat && !echec && m && (
        <div className="space-y-5">
          <label className="flex items-start justify-between gap-4 cursor-pointer">
            <span>
              <span className="font-medium text-sm block">Activer l'assistant</span>
              <span className="text-xs text-base-content/70">Visible par tous les gestionnaires. Il consulte leurs données, sans rien modifier.</span>
            </span>
            <input type="checkbox" className="toggle toggle-primary mt-1" checked={etat.actif} disabled={envoi}
              onChange={e => enregistrer({ agent_ia_actif: String(e.target.checked) }, e.target.checked ? 'Assistant activé.' : 'Assistant désactivé.')} />
          </label>
          <p className={`text-sm rounded-xl px-4 py-3 ${etat.cleConfiguree ? 'bg-base-200/60' : 'border border-warning/50'}`}>
            {etat.cleConfiguree
              ? <>Modèle : <strong className="break-all">{etat.modele}</strong> ({etat.fournisseur})</>
              : "La clé du modèle n'est pas encore sur le serveur : l'assistant reste invisible, même activé."}
          </p>
          <form className="grid sm:grid-cols-[1fr_1fr_auto] gap-3 items-end"
            onSubmit={e => { e.preventDefault(); enregistrer({ agent_ia_messages_jour: jour, agent_ia_jetons_mois: mois }, 'Limites enregistrées.'); }}>
            <label className="text-sm">Questions par gestionnaire et par jour
              <input type="number" min={1} max={500} required value={jour} onChange={e => setJour(e.target.value)} className="input input-bordered w-full mt-1" /></label>
            <label className="text-sm">Jetons par mois, toute la plateforme
              <input type="number" min={1000} max={1000000000} required value={mois} onChange={e => setMois(e.target.value)} className="input input-bordered w-full mt-1" /></label>
            <button type="submit" className="btn btn-outline" disabled={envoi || (jour === String(etat.messagesJour) && mois === String(etat.jetonsMois))}>Enregistrer</button>
          </form>
          <div>
            <p className="text-xs text-base-content/70 mb-2">30 derniers jours. Les conversations ne sont pas visibles ici.</p>
            <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {([
                ['Réponses', nb(m.reponses), `${nb(m.gestionnaires)} gestionnaire${m.gestionnaires > 1 ? 's' : ''}`],
                ['Avis', `${nb(m.utiles)} utiles`, `${nb(m.inutiles)} pas utiles`],
                ['Non fiables, écartées', nb(m.refusees), `${nb(m.erreurs)} panne${m.erreurs > 1 ? 's' : ''}`],
                ['Jetons ce mois', nb(etat.jetonsUtilises), m.duree_s === null ? 'Durée : aucune mesure' : `${nb(m.duree_s)} s par réponse`],
              ] as const).map(([label, valeur, detail]) => (
                <div key={label} className="bg-base-200/60 rounded-xl p-3">
                  <dt className="text-xs text-base-content/70">{label}</dt>
                  <dd className="font-bold tabular-nums">{valeur}</dd>
                  <dd className="text-xs text-base-content/70">{detail}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      )}
    </section>
  );
};

export default AgentCard;
