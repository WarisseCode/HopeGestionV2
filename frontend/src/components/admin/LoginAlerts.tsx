// Alerte « connexions échouées à répétition » (page Activité et Vue d'ensemble).
// Rien à signaler => rien à l'écran. Échec du contrôle => on le dit : le silence
// serait compris comme « tout va bien ».
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { API_URL } from '../../config';
import { apiCall } from '../../utils/apiUtils';
import { formatDateTime } from '../../utils/auditLabels';

interface LoginAlert {
  kind: 'account' | 'ip';
  value: string;
  attempts: number;
  others: number; // adresses IP distinctes (compte) ou comptes distincts (adresse IP)
  last_at: string;
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

const LoginAlerts: React.FC<{ refreshKey?: number }> = ({ refreshKey = 0 }) => {
  const [alerts, setAlerts] = useState<LoginAlert[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    apiCall<{ alerts: LoginAlert[] }>(`${API_URL}/admin/audit-logs/login-alerts`)
      .then(data => { if (active) { setAlerts(data.alerts || []); setFailed(false); } })
      .catch(() => { if (active) { setAlerts([]); setFailed(true); } });
    return () => { active = false; };
  }, [refreshKey]);

  if (failed) {
    return <p role="status" className="text-sm text-error">Le contrôle des connexions suspectes n'a pas pu être fait.</p>;
  }
  if (alerts.length === 0) return null;

  return (
    <section aria-label="Connexions suspectes" className="bg-base-100 rounded-2xl p-4 shadow-sm border border-error/40">
      <h2 className="font-semibold flex items-center gap-2 text-error">
        <ShieldAlert size={18} className="shrink-0" /> Connexions échouées à répétition
      </h2>
      <p className="text-xs text-base-content/60 mt-1">Au cours des dernières 24 heures.</p>
      <ul className="mt-3 divide-y divide-base-200">
        {alerts.map(a => (
          <li key={`${a.kind}-${a.value}`} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <div className="flex-1 min-w-[200px]">
              <p className="text-sm font-medium break-all">{a.kind === 'account' ? 'Compte' : 'Adresse IP'} {a.value}</p>
              <p className="text-xs text-base-content/60">
                {plural(a.attempts, 'échec', 'échecs')}
                {a.kind === 'account'
                  ? ` depuis ${plural(a.others, 'adresse IP', 'adresses IP')}`
                  : ` sur ${plural(a.others, 'email', 'emails')}`}
                {' • dernier : '}{formatDateTime(a.last_at)}
              </p>
            </div>
            <Link to={`/admin/activite?${new URLSearchParams({ watch: 'failed_logins', search: a.value })}`} className="btn btn-xs btn-outline">
              Voir les essais
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
};

export default LoginAlerts;
