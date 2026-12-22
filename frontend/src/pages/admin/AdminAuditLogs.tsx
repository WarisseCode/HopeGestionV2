// frontend/src/pages/admin/AdminAuditLogs.tsx
import React, { useState, useEffect } from 'react';
import { 
  Search, 
  RefreshCw, 
  ChevronLeft, 
  ChevronRight,
  Activity,
  ChevronDown,
  ChevronUp
} from 'lucide-react';
import { motion } from 'framer-motion';
import { API_URL } from '../../config';
import { apiCall } from '../../utils/apiUtils';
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

  const fetchLogs = async (p = page) => {
    setLoading(true);
    setLoadError(false);
    try {
      const params = new URLSearchParams();
      params.set('page', p.toString());
      params.set('limit', '30');
      if (searchQuery) params.set('search', searchQuery);
      if (actionFilter !== 'all') params.set('action', actionFilter);
      if (moduleFilter !== 'all') params.set('module', moduleFilter);

      const data = await apiCall<{ logs: AuditLog[]; total: number; totalPages: number; page: number; filters?: { actions: string[]; modules: string[] } }>(`${API_URL}/admin/audit-logs?${params}`);
      setLogs(data.logs || []);
      setTotal(data.total || 0);
      setTotalPages(data.totalPages || 0);
      setPage(data.page || 1);
      if (data.filters) {
        setAvailableActions(data.filters.actions || []);
        setAvailableModules(data.filters.modules || []);
      }
    } catch (error) {
      console.error('Error fetching audit logs:', error);
      setLoadError(true); // une panne ne doit pas s'afficher comme « Aucune activité »
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchLogs(1); }, [searchQuery, actionFilter, moduleFilter]);

  const goToPage = (newPage: number) => {
    setPage(newPage);
    fetchLogs(newPage);
  };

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
            {loadError ? 'Journal indisponible' : `${total} événement${total > 1 ? 's' : ''} enregistré${total > 1 ? 's' : ''}`}
          </p>
        </div>
        <button onClick={() => fetchLogs(page)} className="btn btn-sm btn-outline gap-1">
          <RefreshCw size={14} /> Actualiser
        </button>
      </div>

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
            className="select select-bordered select-sm"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
          >
            <option value="all">Toutes les activités</option>
            {availableActions.map(a => (
              <option key={a} value={a}>{getActionLabel(a).label}</option>
            ))}
          </select>

          <select 
            className="select select-bordered select-sm"
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value)}
          >
            <option value="all">Toutes les sections</option>
            {availableModules.map(m => (
              <option key={m} value={m}>{getModuleLabel(m)}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="bg-base-100 rounded-2xl shadow-sm border border-base-200 overflow-hidden">
        <div className="overflow-x-auto">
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
                <tr>
                  <td colSpan={5} className="text-center py-12">
                    <p className="font-medium text-error">Le journal n'a pas pu être chargé.</p>
                    <button onClick={() => fetchLogs(page)} className="btn btn-sm btn-outline mt-3">Réessayer</button>
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-center py-12 text-base-content/60">
                    <Activity size={36} className="mx-auto mb-2 opacity-30" />
                    <p className="font-medium">Aucune activité trouvée</p>
                    <p className="text-sm mt-1">Les événements apparaîtront ici au fur et à mesure</p>
                  </td>
                </tr>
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
                        <td className="min-w-[210px]">
                          <span className={`font-semibold text-[13px] whitespace-normal leading-tight ${info.tone}`}>
                            {info.label}
                          </span>
                        </td>
                        <td className="text-sm text-base-content/60">{getModuleLabel(log.module)}</td>
                        <td className="text-xs text-base-content/60 max-w-[280px]">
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
                            <dl className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 text-xs">
                              {[
                                ...details,
                                { label: 'Adresse IP', value: log.ip_address || '—' },
                                { label: 'Navigateur', value: log.user_agent || '—' },
                              ].map((line, i) => (
                                <div key={`${line.label}-${i}`} className="bg-base-100 rounded-lg p-2 min-w-0">
                                  <dt className="text-base-content/60">{line.label}</dt>
                                  <dd className="font-medium text-base-content/80 break-words">{line.value}</dd>
                                </div>
                              ))}
                            </dl>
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
          <div className="flex items-center justify-between px-6 py-4 border-t border-base-200">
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
