// Synthèse des abonnements : l'état de santé en un coup d'œil + la liste des comptes à relancer.
//
// POURQUOI : la page ne montrait que les plans et la liste brute des abonnés ; il fallait tout
// parcourir pour savoir qui allait perdre son accès. Tous les chiffres viennent du serveur
// (GET /admin/subscriptions/overview) et reposent sur des états réels de la base ; rien n'est estimé.
// Visible par l'admin comme par la direction (lecture seule, aucune action ici).
import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Clock, CreditCard, Hourglass, TrendingDown, TrendingUp, Users } from 'lucide-react';
import { API_URL } from '../../config';
import { apiCall } from '../../utils/apiUtils';

interface FollowUpItem {
  id: number;
  userName: string | null;
  userEmail: string | null;
  planName: string | null;
  expiresAt: string;
  expired: boolean;
}

interface Overview {
  payingActive: number;
  expiring7: number;
  expiring30: number;
  expired: number;
  pendingPayment: number;
  failedPayments30d: number;
  revenueThisMonth: number;
  revenueLastMonth: number;
  followUp: FollowUpItem[];
}

const fcfa = (v: number) => `${Math.round(v).toLocaleString('fr-FR')} FCFA`;

interface TileProps {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  hint?: string;
  // 'warn' / 'bad' ne s'allument que si le chiffre demande une action (> 0)
  tone?: 'neutral' | 'warn' | 'bad';
}

const Tile: React.FC<TileProps> = ({ icon, label, value, hint, tone = 'neutral' }) => {
  const toneClass = tone === 'bad' ? 'text-error' : tone === 'warn' ? 'text-warning' : 'text-base-content';
  return (
    <div className="bg-base-100 rounded-2xl p-4 shadow-sm border border-base-200">
      <div className="flex items-center gap-2 text-xs text-base-content/60 mb-2">
        {icon}
        <span>{label}</span>
      </div>
      <p className={`text-2xl font-bold leading-tight ${toneClass}`}>{value}</p>
      {hint && <p className="text-xs text-base-content/50 mt-1">{hint}</p>}
    </div>
  );
};

interface Props {
  /** Change quand la page parente recharge (attribution, annulation, actualisation). */
  reloadKey?: number;
}

const SubscriptionOverview: React.FC<Props> = ({ reloadKey = 0 }) => {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      setData(await apiCall<Overview>(`${API_URL}/admin/subscriptions/overview`));
    } catch (e) {
      console.error('Error fetching subscriptions overview:', e);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load, reloadKey]);

  if (loading && !data) {
    return (
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        {[1, 2, 3, 4, 5, 6].map(i => <div key={i} className="h-24 bg-base-100 rounded-2xl animate-pulse border border-base-200" />)}
      </div>
    );
  }

  // Une panne doit se voir : on n'affiche pas des zéros qui ressemblent à une vraie situation calme.
  if (failed || !data) {
    return (
      <div className="bg-error/10 border border-error/20 text-error text-sm rounded-2xl p-4 flex items-center justify-between gap-3">
        <span>La synthèse des abonnements n'a pas pu être chargée.</span>
        <button onClick={load} className="btn btn-xs btn-outline btn-error">Réessayer</button>
      </div>
    );
  }

  const delta = data.revenueLastMonth > 0
    ? Math.round(((data.revenueThisMonth - data.revenueLastMonth) / data.revenueLastMonth) * 100)
    : null;
  const up = delta !== null && delta >= 0;

  return (
    <section aria-label="Synthèse des abonnements" className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        <Tile
          icon={<Users size={14} />}
          label="Abonnés payants actifs"
          value={data.payingActive}
          hint="Plan payant, non expiré"
        />
        <Tile
          icon={<Clock size={14} />}
          label="Expirent sous 7 jours"
          value={data.expiring7}
          hint={`${data.expiring30} sous 30 jours`}
          tone={data.expiring7 > 0 ? 'warn' : 'neutral'}
        />
        <Tile
          icon={<AlertTriangle size={14} />}
          label="Expirés à renouveler"
          value={data.expired}
          hint="Date de fin dépassée"
          tone={data.expired > 0 ? 'bad' : 'neutral'}
        />
        <Tile
          icon={<Hourglass size={14} />}
          label="En attente de paiement"
          value={data.pendingPayment}
          hint="Paiement commencé, non terminé (30 j)"
          tone={data.pendingPayment > 0 ? 'warn' : 'neutral'}
        />
        <Tile
          icon={<CreditCard size={14} />}
          label="Paiements échoués"
          value={data.failedPayments30d}
          hint="30 derniers jours"
          tone={data.failedPayments30d > 0 ? 'bad' : 'neutral'}
        />
        <Tile
          icon={up ? <TrendingUp size={14} /> : <TrendingDown size={14} />}
          label="Revenus du mois"
          value={fcfa(data.revenueThisMonth)}
          hint={delta === null
            ? `Mois dernier : ${fcfa(data.revenueLastMonth)}`
            : `${up ? '+' : ''}${delta} % vs mois dernier (${fcfa(data.revenueLastMonth)})`}
        />
      </div>

      <div className="bg-base-100 rounded-2xl shadow-sm border border-base-200 overflow-hidden">
        <div className="px-5 py-3 border-b border-base-200">
          <h3 className="font-bold">À suivre</h3>
          <p className="text-xs text-base-content/60">Abonnements payants expirés ou qui se terminent dans les 30 jours.</p>
        </div>
        {data.followUp.length === 0 ? (
          <p className="px-5 py-6 text-sm text-base-content/60">Rien à relancer pour le moment.</p>
        ) : (
          <ul className="divide-y divide-base-200">
            {data.followUp.map(item => (
              <li key={item.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium text-sm truncate">{item.userName || 'Utilisateur'}</p>
                  <p className="text-xs text-base-content/60 truncate">{item.userEmail}</p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  {item.planName && <span className="badge badge-sm badge-ghost">{item.planName}</span>}
                  <span className={`badge badge-sm ${item.expired ? 'badge-error' : 'badge-warning'}`}>
                    {item.expired ? 'Expiré le ' : 'Expire le '}
                    {new Date(item.expiresAt).toLocaleDateString('fr-FR')}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};

export default SubscriptionOverview;
