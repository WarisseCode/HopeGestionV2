// Carte de données sous une réponse de l'assistant. Elle est construite par le serveur à partir
// de la base, sans passer par le modèle : ses chiffres font foi.
import React from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import type { Carte, LigneCarte } from '../../api/agentApi';
import Relances from './Relances';

const TONS = { alerte: 'text-error', ok: 'text-success', neutre: 'text-base-content' } as const;
const VISIBLES = 5;

const Ligne: React.FC<{ ligne: LigneCarte; onNavigate: () => void }> = ({ ligne, onNavigate }) => {
  const contenu = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium break-words">{ligne.titre}</span>
        {ligne.detail && <span className="block text-xs text-base-content/70 break-words">{ligne.detail}</span>}
      </span>
      {ligne.valeur && <span className={`text-sm font-semibold tabular-nums whitespace-nowrap ${TONS[ligne.ton ?? 'neutre']}`}>{ligne.valeur}</span>}
    </>
  );
  const classes = 'flex items-center gap-3 px-3 py-2.5';
  return ligne.lien
    ? <Link to={ligne.lien} onClick={onNavigate} className={`${classes} hover:bg-base-200/60`}>{contenu}</Link>
    : <div className={classes}>{contenu}</div>;
};

const CarteDonnees: React.FC<{ carte: Carte; messageId: number; onNavigate: () => void }> = ({ carte, messageId, onNavigate }) => {
  const [tout, setTout] = React.useState(false);
  const lignes = tout ? carte.lignes : carte.lignes.slice(0, VISIBLES);
  const caches = carte.lignes.length - lignes.length;
  return (
    <section aria-label={carte.titre} className="rounded-xl border border-base-300 bg-base-100 overflow-hidden">
      <h3 className="px-3 pt-3 pb-2 text-sm font-bold">{carte.titre}</h3>
      {!!carte.resume?.length && (
        <dl className="flex flex-wrap gap-x-5 gap-y-1 px-3 pb-3">
          {carte.resume.map(r => (
            <div key={r.label}>
              <dt className="text-xs text-base-content/70">{r.label}</dt>
              <dd className="text-sm font-semibold tabular-nums">{r.valeur}</dd>
            </div>
          ))}
        </dl>
      )}
      {!!carte.messages?.length && <Relances messageId={messageId} messages={carte.messages} prepareLe={carte.prepare_le} onNavigate={onNavigate} />}
      {lignes.length > 0 && (
        <div className="divide-y divide-base-200 border-t border-base-200">
          {lignes.map((l, i) => <Ligne key={i} ligne={l} onNavigate={onNavigate} />)}
        </div>
      )}
      {caches > 0 && (
        <button type="button" onClick={() => setTout(true)} className="w-full px-3 py-2.5 text-sm text-primary font-medium border-t border-base-200 hover:bg-base-200/60">
          Afficher {caches} de plus
        </button>
      )}
      {!caches && !!carte.autres && (
        <p className="px-3 py-2 text-xs text-base-content/70 border-t border-base-200">Et {carte.autres} de plus, à retrouver dans la page.</p>
      )}
      {carte.lien && (
        <Link to={carte.lien} onClick={onNavigate} className="flex items-center justify-between px-3 py-2.5 text-sm font-medium text-primary border-t border-base-200 hover:bg-base-200/60">
          Ouvrir la page <ChevronRight size={16} aria-hidden="true" />
        </Link>
      )}
    </section>
  );
};

export default CarteDonnees;
