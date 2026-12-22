// frontend/src/pages/admin/AdminAuditLogs.tsx
import React, { useState, useEffect, useRef } from 'react';
import { 
  Search, 
  RefreshCw, 
  ChevronLeft, 
  ChevronRight,
  Activity,
  ChevronDown,
  ChevronUp,
  Download
} from 'lucide-react';
import { motion } from 'framer-motion';
import { useLocation } from 'react-router-dom';
import toast from 'react-hot-toast';
import { API_URL } from '../../config';
import { apiCall } from '../../utils/apiUtils';
import LoginAlerts from '../../components/admin/LoginAlerts';
import { useListFetch } from '../../hooks/useListFetch';
import { describeDetails, formatDateTime, getActionLabel, getModuleLabel } from '../../utils/auditLabels';

interface AuditLog {
  id: string; // UUID
  user_id: string;
  action: string;
  module: string | null;
  entity_type: string;
  entity_id: string;
  details: unknown;
  user_name: string | null; // auteur résolu par le serveur (nom ou email)
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
}

// Traduit le user_name technique en nom lisible
const formatUserName = (name: string | null): string => {
  if (!name) return 'Système';
  if (name === 'System/Unknown') return 'Système / Inconnu';
  if (name === 'emergency') return 'Code de secours';
  return name;
};

// ── Période ───────────────────────────────────────────────────────────────
type Period = 'all' | 'today' | '7d' | '30d' | 'custom';
const PERIODS: { key: Period; label: string }[] = [
  { key: 'all', label: 'Toute la période' },
  { key: 'today', label: "Aujourd'hui" },
  { key: '7d', label: '7 derniers jours' },
  { key: '30d', label: '30 derniers jours' },
  { key: 'custom', label: 'Dates choisies' },
];

/** Bornes [from, to[ en heure locale. `new Date(a, m, j)` = minuit local, alors que
 *  `new Date('2026-12-22')` serait minuit UTC (décalage d'une heure au Bénin). */
const periodBounds = (period: Period, fromDay: string, toDay: string): { from?: Date; to?: Date } => {
  const now = new Date();
  const daysAgo = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n);
  const localDay = (day: string, plus = 0) => {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(y, m - 1, d + plus);
  };
  if (period === 'today') return { from: daysAgo(0) };
  if (period === '7d') return { from: daysAgo(6) }; // aujourd'hui compris
  if (period === '30d') return { from: daysAgo(29) };
  if (period === 'custom') {
    return {
      from: fromDay ? localDay(fromDay) : undefined,
      to: toDay ? localDay(toDay, 1) : undefined, // le dernier jour est inclus en entier
    };
  }
  return {};
};

// ── Raccourcis « À surveiller » (groupes définis côté serveur) ─────────────
const WATCHES = [
  { key: 'failed_logins', label: 'Connexions échouées' },
  { key: 'denied', label: 'Accès refusés' },
  { key: 'deletions', label: 'Suppressions' },
  { key: 'maintenance', label: 'Maintenance' },
];

// ── Export ────────────────────────────────────────────────────────────────
const EXPORT_MAX = 10000;

/** Cellule CSV. L'apostrophe devant = + - @ empêche Excel d'exécuter la valeur comme une
 *  formule : l'email ou le navigateur sont saisis par le visiteur, donc non fiables. */
const csvCell = (value: string): string => {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
};

const downloadCsv = (rows: AuditLog[]) => {
  const lines = [
    ['Date', 'Heure', 'Utilisateur', 'Activité', 'Section', 'Détails', 'Adresse IP', 'Navigateur'],
    ...rows.map(l => {
      const d = new Date(l.created_at);
      return [
        d.toLocaleDateString('fr-FR'), d.toLocaleTimeString('fr-FR'), formatUserName(l.user_name),
        getActionLabel(l.action).label, getModuleLabel(l.module),
        describeDetails(l.details).map(x => `${x.label} : ${x.value}`).join(' | '),
        l.ip_address || '', l.user_agent || '',
      ];
    }),
  ].map(cells => cells.map(csvCell).join(';'));
  // BOM : sans lui, Excel affiche mal les accents. Point-virgule : séparateur d'Excel en français.
  const url = URL.createObjectURL(new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const link = document.createElement('a');
  link.href = url;
  link.download = `journal-activite_${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.csv`;
  link.click();
  URL.revokeObjectURL(url);
};

const LogDetails: React.FC<{ log: AuditLog }> = ({ log }) => (
  <dl className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 text-xs">
    {[
      ...describeDetails(log.details),
      { label: 'Adresse IP', value: log.ip_address || '—' },
      { label: 'Navigateur', value: log.user_agent || '—' },
    ].map((line, i) => (
      <div key={`${line.label}-${i}`} className="bg-base-100 rounded-lg p-2 min-w-0">
        <dt className="text-base-content/60">{line.label}</dt>
        <dd className="font-medium text-base-content/80 break-words">{line.value}</dd>
      </div>
    ))}
  </dl>
);

const AdminAuditLogs: React.FC = () => {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [actionFilter, setActionFilter] = useState('all');
  const [moduleFilter, setModuleFilter] = useState('all');
  const [availableActions, setAvailableActions] = useState<string[]>([]);
  const [availableModules, setAvailableModules] = useState<string[]>([]);
  const [expandedRow, setExpandedRow] = useState<string | null>(null);
  const [period, setPeriod] = useState<Period>('all');
  const [fromDay, setFromDay] = useState('');
  const [toDay, setToDay] = useState('');
  const [watch, setWatch] = useState<string | null>(null);
  const [watchCounts, setWatchCounts] = useState<Record<string, number> | null>(null);
  // Numéro de la dernière demande : une réponse lente ne doit pas écraser une plus récente.
  const lastRequest = useRef(0);
  const [exporting, setExporting] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  // Lien « Voir les essais » d'une alerte : applique les filtres portés par l'adresse.
  // On suit location.key (et pas l'adresse) pour que recliquer le même lien refasse effet.
  const location = useLocation();
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const linkedWatch = q.get('watch');
    if (!linkedWatch || !WATCHES.some(w => w.key === linkedWatch)) return;
    setActionFilter('all'); setModuleFilter('all'); setPeriod('all');
    setWatch(linkedWatch);
    setSearchQuery(q.get('search') || '');
  }, [location.key, location.search]);

  const invalidRange = period === 'custom' && !!fromDay && !!toDay && fromDay > toDay;
  const hasFilters = !!searchQuery || actionFilter !== 'all' || moduleFilter !== 'all' || period !== 'all' || !!watch;

  const resetFilters = () => {
    setSearchQuery(''); setActionFilter('all'); setModuleFilter('all');
    setPeriod('all'); setFromDay(''); setToDay(''); setWatch(null);
  };
  // Un raccourci repart d'une liste non filtrée (hors période) : le nombre affiché sur le
  // bouton est ainsi exactement le nombre de lignes obtenues.
  const toggleWatch = (key: string) => {
    setSearchQuery(''); setActionFilter('all'); setModuleFilter('all');
    setWatch(watch === key ? null : key);
  };

  // Mêmes filtres pour l'écran et pour l'export : le fichier contient ce qu'on voit.
  const filterParams = (p: number, limit: number): URLSearchParams => {
    const params = new URLSearchParams({ page: String(p), limit: String(limit) });
    if (searchQuery) params.set('search', searchQuery);
    if (actionFilter !== 'all') params.set('action', actionFilter);
    if (moduleFilter !== 'all') params.set('module', moduleFilter);
    if (watch) params.set('watch', watch);
    const { from, to } = periodBounds(period, fromDay, toDay);
    if (from) params.set('from', from.toISOString());
    if (to) params.set('to', to.toISOString());
    return params;
  };

  const exportLogs = async () => {
    setExporting(true);
    try {
      const params = filterParams(1, EXPORT_MAX);
      params.set('export', '1');
      const data = await apiCall<{ logs: AuditLog[]; total: number }>(`${API_URL}/admin/audit-logs?${params}`);
      downloadCsv(data.logs);
      if (data.total > data.logs.length) {
        toast(`Export limité aux ${data.logs.length} actions les plus récentes sur ${data.total}. Choisissez une période pour le reste.`, { duration: 8000 });
      } else {
        toast.success(`${data.logs.length} action${data.logs.length > 1 ? 's' : ''} exportée${data.logs.length > 1 ? 's' : ''}`);
      }
    } catch (error) {
      console.error('Error exporting audit logs:', error);
      toast.error("L'export n'a pas pu être fait.");
    } finally {
      setExporting(false);
    }
  };

  const fetchLogs = async (p = page) => {
    if (invalidRange) return;
    const request = ++lastRequest.current;
    setLoading(true);
    setLoadError(false);
    try {
      const params = filterParams(p, 30);

      const data = await apiCall<{ logs: AuditLog[]; total: number; totalPages: number; page: number; watchCounts?: Record<string, number> | null; filters?: { actions: string[]; modules: string[] } }>(`${API_URL}/admin/audit-logs?${params}`);
      if (request !== lastRequest.current) return;
      setLogs(data.logs || []);
      setWatchCounts(data.watchCounts || null);
      setTotal(data.total || 0);
      setTotalPages(data.totalPages || 0);
      setPage(data.page || 1);
      if (data.filters) {
        setAvailableActions(data.filters.actions || []);
        setAvailableModules(data.filters.modules || []);
      }
    } catch (error) {
      if (request !== lastRequest.current) return;
      console.error('Error fetching audit logs:', error);
      setLoadError(true); // une panne ne doit pas s'afficher comme « Aucune activité »
    } finally {
      if (request === lastRequest.current) setLoading(false);
    }
  };

  useListFetch(() => fetchLogs(1), searchQuery, [actionFilter, moduleFilter, period, fromDay, toDay, watch].join('|'));

  const goToPage = (newPage: number) => {
    setPage(newPage);
    fetchLogs(newPage);
  };

  // Partagés par les cartes (mobile) et le tableau (ordinateur).
  const errorState = (
    <div className="text-center py-12 px-4">
      <p className="font-medium text-error">Le journal n'a pas pu être chargé.</p>
      <button onClick={() => fetchLogs(page)} className="btn btn-sm btn-outline mt-3">Réessayer</button>
    </div>
  );
  const emptyState = (
    <div className="text-center py-12 px-4 text-base-content/60">
      <Activity size={36} className="mx-auto mb-2 opacity-30" />
      <p className="font-medium">Aucune activité trouvée</p>
      <p className="text-sm mt-1">
        {hasFilters ? 'Aucune action ne correspond à ces filtres.' : 'Les événements apparaîtront ici au fur et à mesure'}
      </p>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Activity className="w-6 h-6 text-primary" />
            Historique des Activités
          </h1>
          <p className="text-base-content/60">
            {loadError ? 'Journal indisponible' : `${total} événement${total > 1 ? 's' : ''} ${hasFilters ? 'trouvé' : 'enregistré'}${total > 1 ? 's' : ''}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={exportLogs} disabled={exporting || loading || loadError || invalidRange || total === 0} className="btn btn-sm btn-outline gap-1">
            <Download size={14} /> {exporting ? 'Export en cours…' : 'Exporter'}
          </button>
          <button onClick={() => { fetchLogs(page); setRefreshKey(k => k + 1); }} className="btn btn-sm btn-outline gap-1">
            <RefreshCw size={14} /> Actualiser
          </button>
        </div>
      </div>

      <LoginAlerts refreshKey={refreshKey} />

      {/* Filters */}
      <div className="bg-base-100 rounded-2xl p-4 shadow-sm border border-base-200">
        <div className="flex flex-wrap gap-3 items-center">
          <div className="flex-1 min-w-[200px] relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-base-content/60" />
            <input 
              type="text"
              placeholder="Nom, email ou adresse IP..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="input input-bordered input-sm w-full pl-9"
            />
          </div>

          <select 
            aria-label="Type d'activité"
            className="select select-bordered select-sm w-full sm:w-auto"
            value={actionFilter}
            onChange={(e) => { setActionFilter(e.target.value); setWatch(null); }}
          >
            <option value="all">Toutes les activités</option>
            {availableActions.map(a => (
              <option key={a} value={a}>{getActionLabel(a).label}</option>
            ))}
          </select>

          <select 
            aria-label="Section"
            className="select select-bordered select-sm w-full sm:w-auto"
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value)}
          >
            <option value="all">Toutes les sections</option>
            {availableModules.map(m => (
              <option key={m} value={m}>{getModuleLabel(m)}</option>
            ))}
          </select>

          <select
            aria-label="Période"
            className="select select-bordered select-sm w-full sm:w-auto"
            value={period}
            onChange={(e) => setPeriod(e.target.value as Period)}
          >
            {PERIODS.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
        </div>

        {period === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 mt-3 text-sm">
            <label className="flex items-center gap-2">
              <span className="w-6">Du</span>
              <input type="date" value={fromDay} max={toDay || undefined} onChange={(e) => setFromDay(e.target.value)} className="input input-bordered input-sm" />
            </label>
            <label className="flex items-center gap-2">
              <span className="w-6">au</span>
              <input type="date" value={toDay} min={fromDay || undefined} onChange={(e) => setToDay(e.target.value)} className="input input-bordered input-sm" />
            </label>
            {invalidRange && <p role="alert" className="text-error text-xs">La date de début est après la date de fin.</p>}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 mt-4 pt-4 border-t border-base-200">
          <span className="text-xs font-semibold text-base-content/60 w-full sm:w-auto sm:mr-1">À surveiller</span>
          {WATCHES.map(w => {
            const count = watchCounts?.[w.key];
            return (
              <button
                key={w.key}
                type="button"
                aria-pressed={watch === w.key}
                onClick={() => toggleWatch(w.key)}
                className={`btn btn-sm rounded-full font-medium ${watch === w.key ? 'btn-primary' : 'btn-outline border-base-300'}`}
              >
                {w.label}
                {count !== undefined && <span className="tabular-nums opacity-70">{count}</span>}
              </button>
            );
          })}
          {hasFilters && (
            <button type="button" onClick={resetFilters} className="btn btn-sm btn-ghost">Effacer les filtres</button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="bg-base-100 rounded-2xl shadow-sm border border-base-200 overflow-hidden">
        {/* Sous 1280 px (menu latéral compris) : une carte par action, sans défilement horizontal */}
        <div className="xl:hidden" data-testid="audit-cards">
          {loading ? (
            <div className="p-4 space-y-3">
              {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-16 bg-base-200 rounded animate-pulse" />)}
            </div>
          ) : loadError ? errorState : logs.length === 0 ? emptyState : (
            <ul className="divide-y divide-base-200">
              {logs.map(log => {
                const info = getActionLabel(log.action);
                const isExpanded = expandedRow === log.id;
                return (
                  <li key={log.id}>
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedRow(isExpanded ? null : log.id)}
                      className="w-full text-left p-4 flex items-start gap-3"
                    >
                      <span className="flex-1 min-w-0">
                        <span className={`block font-semibold text-sm leading-snug ${info.tone}`}>{info.label}</span>
                        <span className="block text-sm mt-1 break-words">{formatUserName(log.user_name)}</span>
                        <span className="block text-xs text-base-content/60 mt-1 tabular-nums">
                          <time dateTime={log.created_at}>{formatDateTime(log.created_at)}</time>
                          {log.module && ` • ${getModuleLabel(log.module)}`}
                        </span>
                      </span>
                      {isExpanded ? <ChevronUp size={18} className="shrink-0 mt-0.5" /> : <ChevronDown size={18} className="shrink-0 mt-0.5" />}
                    </button>
                    {isExpanded && <div className="bg-base-200/30 px-4 py-3"><LogDetails log={log} /></div>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="hidden xl:block overflow-x-auto">
          <table className="table w-full">
            <thead>
              <tr className="text-xs uppercase tracking-wider">
                <th>Date et heure</th>
                <th>Utilisateur</th>
                <th>Activité</th>
                <th>Section</th>
                <th>Détails</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                Array.from({ length: 8 }).map((_, i) => (
                  <tr key={i}><td colSpan={5}><div className="h-8 bg-base-200 rounded animate-pulse" /></td></tr>
                ))
              ) : loadError ? (
                <tr><td colSpan={5}>{errorState}</td></tr>
              ) : logs.length === 0 ? (
                <tr><td colSpan={5}>{emptyState}</td></tr>
              ) : (
                logs.map((log, index) => {
                  const info = getActionLabel(log.action);
                  const details = describeDetails(log.details);
                  const isExpanded = expandedRow === log.id;
                  const toggle = () => setExpandedRow(isExpanded ? null : log.id);

                  return (
                    <React.Fragment key={log.id}>
                      <motion.tr
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ delay: index * 0.015 }}
                        className="hover:bg-base-200/30 transition-colors cursor-pointer"
                        onClick={toggle}
                      >
                        <td className="text-xs text-base-content/80 whitespace-nowrap tabular-nums">
                          <time dateTime={log.created_at}>{formatDateTime(log.created_at)}</time>
                        </td>
                        <td>
                          <span className="font-medium text-sm">{formatUserName(log.user_name)}</span>
                        </td>
                        <td className="min-w-[170px]">
                          <span className={`font-semibold text-[13px] whitespace-normal leading-tight ${info.tone}`}>
                            {info.label}
                          </span>
                        </td>
                        <td className="text-sm text-base-content/60">{getModuleLabel(log.module)}</td>
                        {/* w-full + max-w-0 : prend la place restante et tronque, au lieu d'élargir le tableau */}
                        <td className="text-xs text-base-content/60 w-full max-w-0 min-w-[180px]">
                          <div className="flex items-center gap-2">
                            <span className="truncate flex-1">
                              {details.length > 0 ? details.map(l => `${l.label} : ${l.value}`).join(' • ') : '—'}
                            </span>
                            {/* Vrai bouton : le détail reste accessible au clavier. */}
                            <button
                              type="button"
                              className="btn btn-xs btn-ghost btn-square"
                              aria-expanded={isExpanded}
                              aria-label={isExpanded ? 'Masquer le détail' : 'Voir le détail'}
                              onClick={(e) => { e.stopPropagation(); toggle(); }}
                            >
                              {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                            </button>
                          </div>
                        </td>
                      </motion.tr>
                      {/* Détail : adresse IP et navigateur y sont, pour alléger le tableau */}
                      {isExpanded && (
                        <tr>
                          <td colSpan={5} className="bg-base-200/30 px-6 py-3">
                            <LogDetails log={log} />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-4 border-t border-base-200">
            <p className="text-sm text-base-content/50">
              Page {page} sur {totalPages} ({total} événements)
            </p>
            <div className="flex gap-1">
              <button 
                onClick={() => goToPage(Math.max(1, page - 1))}
                disabled={page <= 1}
                className="btn btn-sm btn-ghost"
              >
                <ChevronLeft size={16} /> Précédent
              </button>
              <button 
                onClick={() => goToPage(Math.min(totalPages, page + 1))}
                disabled={page >= totalPages}
                className="btn btn-sm btn-ghost"
              >
                Suivant <ChevronRight size={16} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default AdminAuditLogs;
