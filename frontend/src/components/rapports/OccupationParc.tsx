import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import type { BuildingStats } from '../../api/reportApi';

interface Props {
  stats: BuildingStats['stats'] | null;
  loading: boolean;
  erreur: boolean;
  onReessayer: () => void;
  /** Fourni en vue « tous les immeubles » : ouvre un immeuble de la liste. */
  onChoisir?: (id: number) => void;
}

const MAX = 4;

/** Taux d'occupation : le chiffre, ce qu'il coûte, et les immeubles où agir en premier. */
const OccupationParc: React.FC<Props> = ({ stats, loading, erreur, onReessayer, onChoisir }) => {
  const [tout, setTout] = useState(false);

  if (erreur) return (
    <div className="py-12 text-center" role="alert">
      <p className="text-base-content/70 mb-3">Le taux d'occupation n'a pas pu être chargé.</p>
      <button type="button" className="btn btn-sm min-h-11" onClick={onReessayer}>Réessayer</button>
    </div>
  );
  if (!stats) return <div className="py-16 grid place-items-center"><Loader2 className="animate-spin text-primary" size={36} aria-label="Chargement" /></div>;
  if (stats.total_lots === 0) return (
    <div className="py-12 text-center text-base-content/70">
      <p>Aucun lot à louer pour le moment.</p>
      <Link to="/dashboard/biens" className="link link-primary inline-block mt-2">Ajouter un lot</Link>
    </div>
  );

  const { total_lots: total, occupied_lots: occupes, reserved_lots: reserves, vacant_lots: vacants } = stats;
  // Mêmes couleurs que la page Parc immobilier. « Autres » : travaux ou statut particulier.
  const parts = [
    { nom: 'Occupés', nb: occupes, couleur: 'bg-emerald-600' },
    { nom: 'Réservés', nb: reserves, couleur: 'bg-sky-600' },
    { nom: 'Vacants', nb: vacants, couleur: 'bg-orange-500' },
    { nom: 'Travaux, autres', nb: total - occupes - reserves - vacants, couleur: 'bg-base-content/40' },
  ].filter(p => p.nb > 0 || p.nom === 'Occupés' || p.nom === 'Vacants');
  const visibles = tout ? stats.buildings : stats.buildings.slice(0, MAX);

  return (
    <div className={`space-y-5 transition-opacity ${loading ? 'opacity-50' : ''}`} aria-busy={loading}>
      <div>
        <p className="text-5xl font-extrabold text-base-content tracking-tight">{stats.occupancy_rate} %</p>
        <p className="text-base-content/70 mt-1">{occupes} {occupes > 1 ? 'lots occupés' : 'lot occupé'} sur {total}</p>
      </div>

      <div>
        <div className="flex gap-0.5 h-3 rounded-full overflow-hidden" aria-hidden="true">
          {parts.filter(p => p.nb > 0).map(p => <div key={p.nom} className={p.couleur} style={{ flexGrow: p.nb, flexBasis: 0 }} />)}
        </div>
        <ul className="flex flex-wrap gap-x-5 gap-y-1 mt-3 text-sm">
          {parts.map(p => (
            <li key={p.nom} className="flex items-center gap-2 text-base-content/80">
              <span className={`h-2.5 w-2.5 rounded-full ${p.couleur}`} aria-hidden="true" />{p.nom} <strong className="text-base-content">{p.nb}</strong>
            </li>
          ))}
        </ul>
      </div>

      {vacants > 0 ? (
        <p className="text-sm rounded-xl bg-base-200 px-4 py-3 text-base-content/80">
          {stats.vacant_rent > 0
            ? <>Loyer non perçu sur les lots vacants : <strong className="text-base-content whitespace-nowrap">{Math.round(stats.vacant_rent).toLocaleString('fr-FR')} F par mois</strong></>
            : 'Aucun loyer renseigné sur les lots vacants.'}
        </p>
      ) : null}

      {onChoisir && stats.buildings.length > 1 && (
        <div>
          <h4 className="text-sm font-bold text-base-content">Par immeuble, les moins remplis d'abord</h4>
          <ul className="mt-1">
            {visibles.map(b => (
              <li key={b.id}>
                <button type="button" onClick={() => onChoisir(b.id)} className="w-[calc(100%+1rem)] text-left rounded-lg px-2 -mx-2 py-2 min-h-11 hover:bg-base-200 focus-visible:outline-2 focus-visible:outline-primary">
                  <span className="flex justify-between gap-3 text-sm">
                    <span className="min-w-0 break-words text-base-content">{b.nom}</span>
                    <span className="shrink-0 text-base-content/70 tabular-nums">{b.occupes} / {b.total} · <strong className="text-base-content">{b.taux} %</strong></span>
                  </span>
                  <span className="block h-1.5 mt-1.5 rounded-full bg-base-300 overflow-hidden" aria-hidden="true">
                    <span className="block h-full rounded-full bg-emerald-600" style={{ width: `${b.taux}%` }} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {stats.buildings.length > MAX && (
            <button type="button" onClick={() => setTout(v => !v)} aria-expanded={tout} className="btn btn-ghost btn-sm min-h-11 mt-1 -ml-2">
              {tout ? 'Réduire la liste' : `Voir les ${stats.buildings.length} immeubles`}
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default OccupationParc;
