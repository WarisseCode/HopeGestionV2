// Accord du locataire pour les rappels WhatsApp, dans l'onglet Profil de sa fiche.
import React, { useCallback, useEffect, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { accordDuLocataire, enregistrerAccord, type AccordLocataire, type EtatAccord, type Moyen } from '../../api/accordsWhatsAppApi';
import { useUser } from '../../contexts/UserContext';
import { dateEcheance, formatDateHeure } from '../../utils/relances';
import Card from '../ui/Card';
import Modal from '../ui/Modal';

const MOYENS: Record<Moyen, string> = { bail: 'Clause du bail signé', formulaire: 'Formulaire papier signé', message: 'Message écrit du locataire' };
const ETATS: Record<EtatAccord, [string, string]> = {
  aucun: ['Pas encore demandé', "Demandez son accord au locataire avant tout envoi automatique."],
  accord: ['Accord enregistré', 'Il peut changer d\'avis à tout moment.'],
  refus: ['Ne veut pas de WhatsApp', 'Il est retiré des envois WhatsApp de la page Relances.'],
  numero_change: ['À redemander', "Son numéro a changé : l'accord portait sur l'ancien."],
};
const jour = (iso: string) => dateEcheance(iso).toLocaleDateString('fr-FR');
// Date locale, pas toISOString : après minuit au Bénin, l'heure UTC est encore la veille.
const aujourdhui = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const AccordWhatsApp: React.FC<{ locataireId: number; peutModifier: boolean }> = ({ locataireId, peutModifier }) => {
  const { user } = useUser();
  const [data, setData] = useState<AccordLocataire | null>(null);
  const [echec, setEchec] = useState(false);
  const [fenetre, setFenetre] = useState<'accord' | 'refus' | null>(null);
  const [moyen, setMoyen] = useState<Moyen | ''>('');
  const [date, setDate] = useState(aujourdhui);
  const [envoi, setEnvoi] = useState(false);

  const charger = useCallback(() => accordDuLocataire(locataireId).then(d => { setData(d); setEchec(false); }).catch(() => setEchec(true)), [locataireId]);
  useEffect(() => { charger(); }, [charger]);

  const phrase = `J'accepte de recevoir par WhatsApp${data?.telephone ? `, au ${data.telephone},` : ''} les rappels liés à mon loyer, envoyés par HopeGestion pour le compte de ${user?.nom || 'mon agence'}. Je peux arrêter à tout moment en répondant STOP ou en prévenant l'agence.`;
  const copier = () => navigator.clipboard.writeText(phrase).then(() => toast.success('Phrase copiée')).catch(() => toast.error("La copie n'a pas marché : sélectionnez le texte."));

  const enregistrer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (fenetre === 'accord' && (!moyen || !data?.telephone)) return;
    setEnvoi(true);
    try {
      const r = await enregistrerAccord(locataireId, fenetre === 'accord' ? { accord: true, moyen: moyen as Moyen, recueilli_le: date, telephone: data!.telephone! } : { accord: false });
      toast.success(r.message);
      setFenetre(null);
      await charger();
    } catch (err) { toast.error((err as Error)?.message || "L'enregistrement n'a pas marché."); }
    finally { setEnvoi(false); }
  };

  return (
    <Card className="p-6">
      <h3 className="font-bold text-base-content/90 mb-4 flex items-center gap-2"><MessageCircle size={18} aria-hidden="true" /> Rappels WhatsApp</h3>
      {echec ? (
        <div role="alert" className="text-sm space-y-3">
          <p>L'accord ne se charge pas.</p>
          <button type="button" onClick={() => { setEchec(false); charger(); }} className="btn btn-sm btn-outline min-h-11">Réessayer</button>
        </div>
      ) : !data ? (
        <div className="h-16 rounded-xl bg-base-300/60 animate-pulse motion-reduce:animate-none!" role="status" aria-label="Chargement de l'accord" />
      ) : (
        <div className="space-y-4 text-sm">
          <div>
            <p className="font-semibold text-base">{ETATS[data.etat][0]}</p>
            <p className="text-base-content/70">{ETATS[data.etat][1]}</p>
          </div>
          {!data.telephone && data.etat !== 'refus' && <p>Numéro absent ou invalide : corrigez la fiche avant d'enregistrer un accord.</p>}
          {peutModifier && (
            <div className="flex flex-wrap gap-2">
              {data.etat !== 'accord' && data.telephone && <button type="button" onClick={() => { setMoyen(''); setDate(aujourdhui()); setFenetre('accord'); }} className="btn btn-sm btn-primary min-h-11">Enregistrer l'accord</button>}
              {data.etat !== 'refus' && <button type="button" onClick={() => setFenetre('refus')} className="btn btn-sm btn-outline min-h-11">{data.etat === 'accord' ? "Retirer l'accord" : 'Enregistrer un refus'}</button>}
            </div>
          )}
          {data.historique.length > 0 && (
            <details>
              <summary className="cursor-pointer font-medium py-2">Historique ({data.historique.length})</summary>
              <ul className="divide-y divide-base-200">
                {data.historique.map(h => (
                  <li key={h.id} className="py-2 break-words">
                    <span className="block font-medium">{h.accord ? `Accord du ${jour(h.recueilli_le)}` : `Refus du ${jour(h.recueilli_le)}`}</span>
                    <span className="block text-xs text-base-content/70">{[h.moyen && MOYENS[h.moyen], h.telephone, `saisi le ${formatDateHeure(h.created_at)}${h.auteur ? ` par ${h.auteur}` : ''}`].filter(Boolean).join(' · ')}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      <Modal isOpen={fenetre !== null} onClose={() => !envoi && setFenetre(null)} title={fenetre === 'refus' ? 'Ne plus écrire par WhatsApp ?' : "Enregistrer l'accord"}>
        <form onSubmit={enregistrer} className="space-y-4">
          {fenetre === 'refus' ? <p>Ce locataire sera retiré des envois WhatsApp de la page Relances. Les notifications dans son espace continuent.</p> : (
            <>
              <div>
                <p className="font-medium">Phrase à faire accepter</p>
                <p className="mt-1 rounded-xl border border-base-300 p-3 text-sm">{phrase}</p>
                <button type="button" onClick={copier} className="btn btn-sm btn-outline min-h-11 mt-2">Copier la phrase</button>
              </div>
              <label className="block"><span className="font-medium">Comment a-t-il donné son accord ?</span>
                <select required value={moyen} onChange={e => setMoyen(e.target.value as Moyen)} className="select select-bordered w-full min-h-11 mt-1 text-base">
                  <option value="" disabled>Choisir</option>
                  {Object.entries(MOYENS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                <span className="block mt-1 text-sm text-base-content/70">Gardez ce document : il prouve l'accord. Un accord oral ne suffit pas.</span>
              </label>
              <label className="block"><span className="font-medium">Date de l'accord</span>
                <input type="date" required value={date} min="2000-01-01" max={aujourdhui()} onChange={e => setDate(e.target.value)} className="input input-bordered w-full min-h-11 mt-1 text-base" />
              </label>
            </>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => setFenetre(null)} disabled={envoi} className="btn btn-outline min-h-11">Annuler</button>
            <button type="submit" disabled={envoi} className="btn btn-primary min-h-11">{envoi ? 'Enregistrement' : fenetre === 'refus' ? 'Enregistrer le refus' : "Enregistrer l'accord"}</button>
          </div>
        </form>
      </Modal>
    </Card>
  );
};

export default AccordWhatsApp;
