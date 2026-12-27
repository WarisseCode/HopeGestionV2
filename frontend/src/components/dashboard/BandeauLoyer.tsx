// Bandeau « loyer à payer » du tableau de bord locataire.
// Les montants et les jours viennent du serveur : même calcul que chez le gestionnaire.
import React from 'react';
import { AlertTriangle, Calendar, CheckCircle2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { dateEcheance } from '../../utils/relances';

export interface Echeance { lease_id: number; logement: string; echeance: string; montant: number; jours: number }

const fcfa = (n: number) => `${new Intl.NumberFormat('fr-FR').format(n)} FCFA`;
const pluriel = (n: number) => `${n} jour${n > 1 ? 's' : ''}`;

const delai = (e: Echeance) => {
  const date = dateEcheance(e.echeance).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  if (e.jours < 0) return `En retard de ${pluriel(-e.jours)} (échéance du ${date})`;
  if (e.jours === 0) return "À payer aujourd'hui";
  return `À payer au plus tard le ${date}, dans ${pluriel(e.jours)}`;
};

const BandeauLoyer: React.FC<{ echeances: Echeance[]; bailActif: boolean }> = ({ echeances, bailActif }) => {
  if (!bailActif) return null; // sans bail, « tout est payé » n'aurait pas de sens
  const urgence = echeances[0]?.jours ?? Infinity;
  const [ton, Icone] = urgence < 0 ? ['border-error/40 bg-error/10', AlertTriangle] as const
    : urgence <= 5 ? ['border-warning/50 bg-warning/10', Calendar] as const
    : ['border-base-300 bg-base-100', echeances.length ? Calendar : CheckCircle2] as const;

  return (
    <section aria-label="Loyer à payer" className={`rounded-2xl border p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-4 ${ton}`}>
      <Icone size={24} aria-hidden="true" className={`shrink-0 hidden sm:block ${urgence < 0 ? 'text-error' : 'text-base-content/70'}`} />
      {echeances.length === 0 ? (
        <p className="flex-1 font-semibold">Vous n'avez aucun loyer à payer pour le moment.</p>
      ) : (
        <ul className="flex-1 min-w-0 space-y-3">
          {echeances.map(e => (
            <li key={`${e.lease_id}-${e.echeance}`}>
              <p className="text-sm text-base-content/80 break-words">
                Loyer de {dateEcheance(e.echeance).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })} · {e.logement}
              </p>
              <p className="text-2xl font-bold tabular-nums">{fcfa(e.montant)}</p>
              <p className={`text-sm font-medium ${e.jours < 0 ? 'text-red-700 dark:text-red-300' : 'text-base-content/80'}`}>{delai(e)}</p>
            </li>
          ))}
        </ul>
      )}
      <Link to="/dashboard/finances" className="btn btn-outline min-h-11 shrink-0 w-full sm:w-auto">Voir mes paiements</Link>
    </section>
  );
};

export default BandeauLoyer;
