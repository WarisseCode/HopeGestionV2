// Mode maintenance : bascule immédiate + programmation. Réservé aux administrateurs.
//
// POURQUOI un composant à part : ce bloc vivait dans l'en-tête de la Vue d'ensemble, noyé parmi
// les statistiques. Il est regroupé dans la rubrique « Plateforme » avec les autres réglages
// sensibles. La logique est reprise telle quelle (enregistrement au clic, retour arrière si le
// serveur refuse) ; seule la mise en page change : le panneau de programmation s'affiche
// maintenant dans le flux de la carte au lieu d'une bulle flottante, plus sûr sur mobile.
import React, { useEffect, useState } from 'react';
import { Wrench } from 'lucide-react';
import { API_URL } from '../../config';
import { apiCall } from '../../utils/apiUtils';

interface MaintenanceStatus {
  enabled: boolean;
  scheduledAt?: string | null;
}

const MaintenanceCard: React.FC = () => {
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [scheduledAt, setScheduledAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showSchedulePanel, setShowSchedulePanel] = useState(false);
  const [customScheduleDate, setCustomScheduleDate] = useState('');

  const fetchStatus = async () => {
    try {
      const data = await apiCall<MaintenanceStatus>(`${API_URL}/admin/maintenance/status`);
      setMaintenanceMode(data.enabled);
      setScheduledAt(data.scheduledAt ?? null);
    } catch (e) {
      console.error('Error fetching maintenance status:', e);
    }
  };

  useEffect(() => { fetchStatus(); }, []);

  const toggleMaintenance = async () => {
    if (busy) return;
    const newState = !maintenanceMode;
    setError('');
    setMaintenanceMode(newState); // optimiste
    setBusy(true);
    try {
      const data = await apiCall<MaintenanceStatus>(`${API_URL}/admin/maintenance/toggle`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: newState }),
      });
      setScheduledAt(data.scheduledAt ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur réseau');
      setMaintenanceMode(!newState); // retour arrière
    } finally {
      setBusy(false);
    }
  };

  const scheduleMaintenance = async (minutesFromNow: number | null, isoDate?: string) => {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      let targetIso: string | null = null;
      if (minutesFromNow !== null) targetIso = new Date(Date.now() + minutesFromNow * 60 * 1000).toISOString();
      else if (isoDate) targetIso = new Date(isoDate).toISOString();
      const data = await apiCall<MaintenanceStatus>(`${API_URL}/admin/maintenance/toggle`, {
        method: 'PUT',
        body: JSON.stringify({ scheduledAt: targetIso }),
      });
      setScheduledAt(data.scheduledAt ?? null);
      setShowSchedulePanel(false);
      setCustomScheduleDate('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur réseau');
    } finally {
      setBusy(false);
    }
  };

  const cancelSchedule = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await apiCall(`${API_URL}/admin/maintenance/schedule`, { method: 'DELETE' });
      setScheduledAt(null);
    } catch { /* non bloquant, comme avant */ } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-base-100 rounded-2xl p-6 shadow-sm border border-base-200">
      <h3 className="font-bold text-lg flex items-center gap-2 mb-1">
        <Wrench size={18} className="text-primary" />
        Mode maintenance
      </h3>
      <p className="text-xs text-base-content/60 mb-4">
        Active : le site affiche une page de maintenance aux utilisateurs ; l'équipe d'administration garde l'accès.
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <span className={`text-xs font-semibold px-2 py-1 rounded-full ${
          maintenanceMode ? 'bg-error/15 text-error' : scheduledAt ? 'bg-warning/15 text-warning' : 'bg-success/15 text-success'
        }`}>
          {maintenanceMode ? 'Maintenance ON' : scheduledAt ? 'Programmée' : 'Site en ligne'}
        </span>
        <label className="flex items-center gap-2 cursor-pointer" title="Activer / désactiver le mode maintenance">
          <span className="text-sm font-medium text-base-content/60">Maintenance</span>
          <input
            type="checkbox"
            className="toggle toggle-error toggle-sm"
            checked={maintenanceMode}
            onChange={toggleMaintenance}
            disabled={busy}
          />
        </label>
        {!maintenanceMode && (
          <button
            className="btn btn-xs btn-ghost gap-1 text-base-content/50 hover:text-warning"
            onClick={() => setShowSchedulePanel(p => !p)}
          >
            🕐 Programmer
          </button>
        )}
      </div>

      {scheduledAt && !maintenanceMode && (
        <div className="mt-3 flex items-center gap-2 text-xs text-warning bg-warning/10 px-2 py-1 rounded-lg w-fit">
          <span>⏰ Prévue le {new Date(scheduledAt).toLocaleString('fr-FR')}</span>
          <button className="btn btn-xs btn-ghost text-error px-1" onClick={cancelSchedule} disabled={busy}>
            ✕ Annuler
          </button>
        </div>
      )}

      {showSchedulePanel && !maintenanceMode && (
        <div className="mt-3 p-3 border border-base-300 rounded-xl max-w-sm">
          <p className="text-xs font-semibold text-base-content/70 mb-2">Activer dans…</p>
          <div className="grid grid-cols-4 gap-1 mb-2">
            {[5, 15, 30, 60].map(min => (
              <button key={min} className="btn btn-xs btn-outline" onClick={() => scheduleMaintenance(min)} disabled={busy}>
                {min < 60 ? `${min} min` : '1 heure'}
              </button>
            ))}
          </div>
          <div className="border-t border-base-200 pt-2">
            <p className="text-xs text-base-content/50 mb-1">Date/heure précise :</p>
            <div className="flex gap-1">
              <input
                type="datetime-local"
                className="input input-xs input-bordered flex-1 text-xs min-w-0"
                value={customScheduleDate}
                onChange={e => setCustomScheduleDate(e.target.value)}
                min={new Date().toISOString().slice(0, 16)}
              />
              <button
                className="btn btn-xs btn-warning"
                onClick={() => scheduleMaintenance(null, customScheduleDate)}
                disabled={!customScheduleDate || busy}
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="mt-3 text-error text-xs bg-error/10 px-2 py-1 rounded border border-error/20">{error}</div>
      )}
    </div>
  );
};

export default MaintenanceCard;
