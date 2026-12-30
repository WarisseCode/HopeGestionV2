// frontend/src/pages/Rapports.tsx
import React, { useState, useEffect } from 'react';
import { 
  FileText, 
  Download, 
  BarChart3,
  Loader2
} from 'lucide-react';
import Button from '../components/ui/Button';
import Card from '../components/ui/Card';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  AreaChart, 
  Area, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer,
  Legend
} from 'recharts';
import { getBuildingStats, exportExcel, getChartData } from '../api/reportApi';
import type { BuildingStats } from '../api/reportApi';
import { getImmeubles } from '../api/bienApi';
import type { Immeuble } from '../api/bienApi';
import OccupationParc from '../components/rapports/OccupationParc';
import { axeCourt } from '../utils/axeCourt';
import toast from 'react-hot-toast';

const Rapports: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'rapports' | 'statistiques'>('statistiques');
  const [immeubles, setImmeubles] = useState<Immeuble[]>([]);
  const [selectedBuildingId, setSelectedBuildingId] = useState<number | 'all'>('all');
  const [stats, setStats] = useState<BuildingStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [statsError, setStatsError] = useState(false);
  const [essai, setEssai] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [chartData, setChartData] = useState<{ name: string; revenus: number; depenses: number }[]>([]);
  const [chartPeriod, setChartPeriod] = useState('6m');
  const [chartLoading, setChartLoading] = useState(false);

  useEffect(() => {
    loadImmeubles();
  }, []);

  useEffect(() => {
    loadChartData();
  }, [chartPeriod]);

  const loadChartData = async () => {
    setChartLoading(true);
    try {
      const data = await getChartData(chartPeriod);
      setChartData(data);
    } catch {
      toast.error('Erreur chargement graphique');
    } finally {
      setChartLoading(false);
    }
  };

  // Chiffres réels, pour un immeuble comme pour tout le parc. Une réponse arrivée après un
  // changement d'immeuble est ignorée, sinon elle s'afficherait sous le mauvais nom.
  useEffect(() => {
    let actuel = true;
    setLoading(true);
    setStatsError(false);
    getBuildingStats(selectedBuildingId)
      .then(data => { if (actuel) setStats(data); })
      .catch(() => { if (actuel) { setStats(null); setStatsError(true); } })
      .finally(() => { if (actuel) setLoading(false); });
    return () => { actuel = false; };
  }, [selectedBuildingId, essai]);

  const loadImmeubles = async () => {
    try {
      const data = await getImmeubles();
      setImmeubles(data);
    } catch (error) {
      console.error(error);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      await exportExcel();
      toast.success('Rapport exporté avec succès');
    } catch (error) {
      toast.error('Erreur lors de l\'exportation');
    } finally {
      setExporting(false);
    }
  };

  const nomImmeuble = selectedBuildingId === 'all' ? 'Tous les immeubles' : immeubles.find(i => i.id === selectedBuildingId)?.nom;
  const finance = stats?.stats.financial_performance;
  const francs = (v?: number) => v === undefined ? '…' : `${Math.round(v).toLocaleString('fr-FR')} F`;
  const cartes = [
    { label: 'Recouvrement', value: !finance ? '…' : finance.total_due > 0 ? `${finance.collection_efficiency} %` : 'Aucun loyer', sub: 'Part des loyers du mois déjà réglée' },
    { label: 'Loyers attendus', value: francs(finance?.total_due), sub: 'Ce mois-ci' },
    { label: 'Loyers réglés', value: francs(finance?.total_paid), sub: 'Ce mois-ci, avances comprises' },
    { label: 'Reste à encaisser', value: francs(finance?.total_remaining), sub: 'Ce mois-ci' },
  ];

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: { opacity: 1, transition: { staggerChildren: 0.1 } }
  };

  const itemVariants = {
    hidden: { y: 20, opacity: 0 },
    visible: { y: 0, opacity: 1 }
  };

  return (
    <motion.div 
      className="space-y-8 max-w-[1700px] mx-auto"
      variants={containerVariants}
      initial="hidden"
      animate="visible"
    >
      {/* Header */}
      <motion.div variants={itemVariants} className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-extrabold text-base-content tracking-tight">
            Rapports & Statistiques
          </h1>
          <p className="text-base-content/60 font-medium mt-1">Analysez la performance de votre parc immobilier.</p>
        </div>
        <div className="flex flex-wrap md:flex-nowrap items-center gap-3 w-full md:w-auto md:shrink-0">
            <select
                aria-label="Filtrer par immeuble"
                className="select select-bordered bg-base-100 shadow-sm rounded-full h-11 min-h-0 flex-1 md:flex-none min-w-44 md:w-56"
                value={selectedBuildingId}
                onChange={(e) => setSelectedBuildingId(e.target.value === 'all' ? 'all' : parseInt(e.target.value))}
            >
                <option value="all">Tous les immeubles</option>
                {immeubles.map(imm => (
                    <option key={imm.id} value={imm.id}>{imm.nom}</option>
                ))}
            </select>
            <Button 
                variant="primary" 
                className="rounded-full pl-4 pr-6 h-10 shadow-lg shadow-primary/20 hover:shadow-primary/40 transition-all font-semibold"
                onClick={handleExport}
                disabled={exporting}
            >
                {exporting ? <Loader2 size={18} className="mr-2 animate-spin" /> : <Download size={18} className="mr-2" />}
                Exporter Excel
            </Button>
        </div>
      </motion.div>

       {/* Tabs */}
     <motion.div variants={itemVariants} className="flex flex-col sm:flex-row justify-between items-center bg-base-100 rounded-2xl p-2 shadow-sm border border-base-200 mb-6">
        <div className="flex p-1 bg-base-200/50 rounded-xl overflow-x-auto w-full sm:w-auto">
             <button
                onClick={() => setActiveTab('statistiques')}
                className={`flex-1 sm:flex-none px-8 py-2.5 rounded-lg text-sm font-bold transition-all duration-300 flex items-center justify-center gap-2 whitespace-nowrap ${
                activeTab === 'statistiques' ? 'bg-base-100 text-primary shadow-md' : 'text-base-content/60 hover:text-base-content'
                }`}
            >
                <BarChart3 size={18} />
                Analyses
            </button>
            <button
                onClick={() => setActiveTab('rapports')}
                className={`flex-1 sm:flex-none px-8 py-2.5 rounded-lg text-sm font-bold transition-all duration-300 flex items-center justify-center gap-2 whitespace-nowrap ${
                activeTab === 'rapports' ? 'bg-base-100 text-primary shadow-md' : 'text-base-content/60 hover:text-base-content'
                }`}
            >
                <FileText size={18} />
                Documents
            </button>
        </div>
      </motion.div>

      {/* Content */}
      <AnimatePresence mode="wait">
      {activeTab === 'statistiques' && (
          <motion.div
             key="stats"
             initial={{ opacity: 0 }}
             animate={{ opacity: 1 }}
             exit={{ opacity: 0 }}
             className="grid grid-cols-1 lg:grid-cols-3 gap-6 lg:gap-8 items-start"
          >
             {/* Chart 1: Revenue vs Expenses */}
             <div className="lg:col-span-2">
                 <Card
                   title="Performance Financière"
                   subtitle="Tous les immeubles"
                   className="border-none shadow-xl bg-base-100"
                   headerActions={
                     <select
                       aria-label="Période du graphique"
                       className="select select-bordered select-xs bg-base-100"
                       value={chartPeriod}
                       onChange={e => setChartPeriod(e.target.value)}
                     >
                       <option value="30d">30 jours</option>
                       <option value="6m">6 mois</option>
                       <option value="1y">1 an</option>
                     </select>
                   }
                 >
                    <div className="h-72 sm:h-80 lg:h-96">
                    {chartLoading ? (
                      <div className="h-full flex items-center justify-center">
                        <Loader2 className="animate-spin text-primary" size={40} />
                      </div>
                    ) : (
                    <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={chartData} margin={{ top: 10, right: 30, left: 0, bottom: 0 }}>
                            <defs>
                                <linearGradient id="colorRevenus" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor="#16a34a" stopOpacity={0.1}/>
                                    <stop offset="95%" stopColor="#16a34a" stopOpacity={0}/>
                                </linearGradient>
                                <linearGradient id="colorDepenses" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor="#dc2626" stopOpacity={0.1}/>
                                    <stop offset="95%" stopColor="#dc2626" stopOpacity={0}/>
                                </linearGradient>
                            </defs>
                            <XAxis dataKey="name" axisLine={false} tickLine={false} />
                            <YAxis axisLine={false} tickLine={false} tickFormatter={axeCourt} />
                            <Tooltip formatter={(v) => `${Number(v).toLocaleString('fr-FR')} F`} contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }} />
                            <CartesianGrid strokeDasharray="3 3" vertical={false} opacity={0.3} />
                            <Area type="monotone" dataKey="revenus" stroke="#16a34a" strokeWidth={3} fillOpacity={1} fill="url(#colorRevenus)" name="Revenus" />
                            <Area type="monotone" dataKey="depenses" stroke="#dc2626" strokeWidth={3} fillOpacity={1} fill="url(#colorDepenses)" name="Dépenses" />
                            <Legend />
                        </AreaChart>
                    </ResponsiveContainer>
                    )}
                    </div>
                 </Card>
             </div>

             <Card title="Taux d'occupation" subtitle={nomImmeuble} className="border-none shadow-xl bg-base-100">
                <OccupationParc
                    stats={stats?.stats ?? null}
                    loading={loading}
                    erreur={statsError}
                    onReessayer={() => setEssai(n => n + 1)}
                    onChoisir={selectedBuildingId === 'all' ? setSelectedBuildingId : undefined}
                />
             </Card>

              {/* Loyers du mois */}
             <div className="lg:col-span-3 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 lg:gap-6">
                {cartes.map(c => (
                    <Card key={c.label} className="border-none shadow-lg bg-base-100">
                         <p className="text-base-content/70 text-sm font-medium">{c.label}</p>
                         <p className="text-2xl font-bold text-base-content tabular-nums">{statsError ? 'Indisponible' : c.value}</p>
                         <p className="text-xs text-base-content/70 mt-1">{c.sub}</p>
                    </Card>
                ))}
             </div>
          </motion.div>
      )}

      {activeTab === 'rapports' && (
          <motion.div
            key="library"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <Card className="border-none shadow-xl bg-base-100 p-8 text-center text-base-content/60">
                <FileText className="mx-auto mb-4 opacity-20" size={60} />
                <p className="text-lg font-medium">Bibliothèque de rapports archivés</p>
                <p className="text-sm opacity-60">Les rapports générés seront listés ici.</p>
            </Card>
          </motion.div>
      )}
      </AnimatePresence>
    </motion.div>
  );
};

export default Rapports;
