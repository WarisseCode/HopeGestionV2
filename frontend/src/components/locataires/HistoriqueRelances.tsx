// Relances d'impayés d'un locataire, dans l'onglet Paiements de sa fiche.
import React, { useCallback, useEffect, useState } from 'react';
import { relancesDuLocataire, type RelanceFaite } from '../../api/relancesApi';
import { formatDateHeure } from '../../utils/relances';

const HistoriqueRelances: React.FC<{ locataireId: number }> = ({ locataireId }) => {
  // null : chargement
  const [relances, setRelances] = useState<RelanceFaite[] | null>(null);
  const [echec, setEchec] = useState(false);

  const charger = useCallback(() => {
    relancesDuLocataire(locataireId).then(r => { setRelances(r.relances); setEchec(false); }).catch(() => setEchec(true));
  }, [locataireId]);
  useEffect(charger, [charger]);

  return (
    <section className="pt-4 space-y-3">
      <div>
        <h3 className="font-bold text-base-content/90 text-lg">Relances d'impayés</h3>
        <p className="text-sm text-base-content/70">Messages ouverts dans WhatsApp depuis l'assistant. HopeGestion ne peut pas savoir s'ils ont été envoyés.</p>
      </div>
      {echec ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
          <span>Les relances ne se chargent pas.</span>
          <button type="button" onClick={() => { setEchec(false); charger(); }} className="btn btn-sm btn-outline min-h-11">Réessayer</button>
        </div>
      ) : relances === null ? (
        <div className="h-16 rounded-xl bg-base-300/60 animate-pulse" role="status" aria-label="Chargement des relances" />
      ) : relances.length === 0 ? (
        <p className="text-sm text-base-content/70">Aucune relance enregistrée.</p>
      ) : (
          <ul className="divide-y divide-base-200 rounded-xl border border-base-300 bg-base-100">
            {relances.map(r => (
              <li key={r.id} className="flex items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{formatDateHeure(r.created_at)}</span>
                  <span className="block text-xs text-base-content/70 break-words">{[r.periode && `Loyer ${/^[ao]/i.test(r.periode) ? "d'" : 'de '}${r.periode}`, r.canal === 'notification' ? 'notification' : 'WhatsApp', r.auteur && `par ${r.auteur}`].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="text-sm font-semibold tabular-nums whitespace-nowrap">{Number(r.montant).toLocaleString('fr-FR')} FCFA</span>
              </li>
            ))}
          </ul>
      )}
    </section>
  );
};

export default HistoriqueRelances;
