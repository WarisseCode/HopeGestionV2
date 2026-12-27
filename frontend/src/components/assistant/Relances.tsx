// Relances d'impayés préparées par l'assistant : le gestionnaire relit, corrige, puis envoie
// lui-même depuis son WhatsApp. Le bouton n'apparaît qu'une fois le message déplié : on ne peut
// pas envoyer un texte sans l'avoir eu sous les yeux.
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, History, MessageCircle, Copy } from 'lucide-react';
import toast from 'react-hot-toast';
import type { MessageRelance } from '../../api/agentApi';
import { dernieresRelances, enregistrerRelance, type RelanceFaite } from '../../api/relancesApi';
import { formatDateHeure } from '../../utils/relances';

interface LigneProps { message: MessageRelance; perime: boolean; derniere?: RelanceFaite; onOuvrir: () => void; onNavigate: () => void }

const Relance: React.FC<LigneProps> = ({ message: m, perime, derniere, onOuvrir, onNavigate }) => {
  const [ouvert, setOuvert] = useState(false);
  const [texte, setTexte] = useState(m.texte);

  const copier = async () => {
    try { await navigator.clipboard.writeText(texte); toast.success('Message copié'); }
    catch { toast.error("Le message n'a pas pu être copié. Sélectionnez-le à la main."); }
  };

  return (
    <li>
      <button type="button" onClick={() => setOuvert(o => !o)} aria-expanded={ouvert} className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-base-200/60">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium break-words">{m.nom}</span>
          <span className="block text-xs text-base-content/70 break-words">{m.detail}</span>
          {derniere && (
            <span className="flex items-start gap-1 text-xs font-medium text-base-content mt-0.5">
              <History size={13} aria-hidden="true" className="shrink-0 mt-px" />
              <span className="min-w-0 break-words">Dernière relance : {formatDateHeure(derniere.created_at)}{derniere.auteur && `, ${derniere.auteur}`}</span>
            </span>
          )}
        </span>
        <span className="text-sm font-semibold tabular-nums whitespace-nowrap text-error">{m.montant}</span>
        <ChevronDown size={16} aria-hidden="true" className={`shrink-0 transition-transform ${ouvert ? 'rotate-180' : ''}`} />
      </button>
      {ouvert && (
        <div className="px-3 pb-3 space-y-2">
          <textarea
            value={texte}
            onChange={e => setTexte(e.target.value)}
            readOnly={perime}
            rows={11}
            aria-label={`Message pour ${m.nom}`}
            className="textarea textarea-bordered w-full text-base md:text-sm leading-snug"
          />
          {!m.telephone && (
            <p className="text-xs text-base-content/70">
              Numéro absent ou invalide. <Link to={`/dashboard/locataires/${m.locataire_id}`} onClick={onNavigate} className="link link-primary">Corriger la fiche</Link>
            </p>
          )}
          {!perime && (
            <div className="flex flex-wrap gap-2">
              {m.telephone && texte.trim() && (
                <a
                  href={`https://wa.me/${m.telephone.slice(1)}?text=${encodeURIComponent(texte)}`}
                  target="_blank" rel="noopener noreferrer" onClick={onOuvrir}
                  className="btn btn-primary min-h-11 flex-1"
                ><MessageCircle size={17} aria-hidden="true" /> Ouvrir dans WhatsApp</a>
              )}
              <button type="button" onClick={copier} disabled={!texte.trim()} className="btn btn-outline min-h-11"><Copy size={16} aria-hidden="true" /> Copier</button>
            </div>
          )}
        </div>
      )}
    </li>
  );
};

const Relances: React.FC<{ messageId: number; messages: MessageRelance[]; prepareLe?: string; onNavigate: () => void }> = ({ messageId, messages, prepareLe, onNavigate }) => {
  // Lu à l'affichage, pas gardé dans la carte : un collègue a pu relancer entre-temps.
  const [faites, setFaites] = useState<Record<number, RelanceFaite>>({});
  useEffect(() => {
    let annule = false;
    dernieresRelances()
      // Un clic a pu être enregistré pendant la lecture : il est plus récent, il reste.
      .then(r => { if (!annule) setFaites(f => ({ ...Object.fromEntries(r.relances.map(x => [x.tenant_id, x])), ...f })); })
      .catch(() => { /* information d'appoint : la relance reste possible sans elle */ });
    return () => { annule = true; };
  }, []);

  const noter = (id: number) => {
    enregistrerRelance(id, messageId)
      .then(r => setFaites(f => ({ ...f, [id]: r.relance })))
      .catch(() => toast.error("Cette relance n'a pas pu être ajoutée à l'historique."));
  };

  // La conversation est conservée : le lendemain, un locataire a pu payer et le montant être faux.
  const date = new Date(prepareLe ?? '');
  const perime = date.toDateString() !== new Date().toDateString();
  return (
    <div className="border-t border-base-200">
      <p className="px-3 py-2 text-xs text-base-content/70">
        {perime
          ? `Relances préparées ${Number.isNaN(date.getTime()) ? 'un autre jour' : `le ${date.toLocaleDateString('fr-FR')}`}. Des loyers ont pu être payés depuis : redemandez-les pour avoir les bons montants.`
          : "Touchez un nom pour relire et corriger le message. Rien n'est envoyé sans vous."}
      </p>
      <ul className="divide-y divide-base-200 border-t border-base-200">
        {messages.map(m => <Relance key={m.locataire_id} message={m} perime={perime} derniere={faites[m.locataire_id]} onOuvrir={() => noter(m.locataire_id)} onNavigate={onNavigate} />)}
      </ul>
    </div>
  );
};

export default Relances;
