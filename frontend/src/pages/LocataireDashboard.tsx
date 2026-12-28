// frontend/src/pages/LocataireDashboard.tsx
import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Home,
  FileText,
  Wallet,
  Calendar,
  CheckCircle2,
  AlertCircle,
  Download,
  Phone,
  MessageSquare
} from 'lucide-react';
import { motion } from 'framer-motion';
import { useUser } from '../contexts/UserContext';
import { 
  KPICard, 
  QuickActions, 
  ActivityFeed, 
  UpcomingEvents,
  DashboardSkeleton
} from '../components/dashboard';
import type { Activity } from '../components/dashboard/ActivityFeed';
import type { UpcomingEvent } from '../components/dashboard/UpcomingEvents';
import { dateEcheance } from '../utils/relances';
import BandeauLoyer, { type Echeance } from '../components/dashboard/BandeauLoyer';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';
import toast from 'react-hot-toast';

import { apiCall } from '../utils/apiUtils';
import { API_URL } from '../config';

const LocataireDashboard: React.FC = () => {
  const { user, stats, loading, refreshStats } = useUser();
  // Statistiques demandées à l'ouverture de l'accueil (plus chargées d'office par UserProvider, T-128).
  // Dépendance sur l'identifiant seul : refreshStats change à chaque rendu du fournisseur et
  // relancerait l'appel en boucle. Les statistiques précédentes restent affichées pendant l'appel.
  React.useEffect(() => {
    if (user) refreshStats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);
  const navigate = useNavigate();
  const location = useLocation();
  const [activities, setActivities] = React.useState<Activity[]>([]);

  React.useEffect(() => {
    const fetchActivities = async () => {
        try {
            const data = await apiCall<{ activities: any[] }>(`${API_URL}/dashboard/activity`);
            if (data.activities) {
                const mapped = data.activities.map((a: any) => ({
                     id: a.id,
                     type: a.type,
                     title: a.title,
                     description: a.description,
                     time: new Date(a.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
                }));
                setActivities(mapped);
            }
        } catch (e) {
            console.error("Error fetching activities", e);
        }
    };
    fetchActivities();
  }, []);

  // Entrée de menu « Mon Logement » (/dashboard/locataire#logement) : amène la carte logement à l'écran
  // (le routeur ne fait pas défiler vers les ancres). location.key : re-clic sur le même lien.
  React.useEffect(() => {
    if (loading || location.hash !== '#logement') return;
    document.getElementById('logement')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [loading, location.hash, location.key]);

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: { 
      opacity: 1, 
      transition: { staggerChildren: 0.05 } 
    }
  };

  const itemVariants = {
    hidden: { y: 20, opacity: 0 },
    visible: { y: 0, opacity: 1 }
  };

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('fr-FR').format(amount) + ' FCFA';
  };

  if (loading) {
    return <DashboardSkeleton type="locataire" />;
  }

  // Stats spécifiques au locataire
  const nomLogement = (stats as any)?.nomLogement || 'Aucun logement';
  const loyerMensuel = (stats as any)?.loyerMensuel || 0;
  const statutContrat = (stats as any)?.statutContrat || 'inactif';
  // Loyers restant à payer, calculés par le serveur ; le plus urgent d'abord.
  const echeances: Echeance[] = (stats as any)?.echeances || [];
  const prochaine = echeances[0];
  const upcomingEvents: UpcomingEvent[] = echeances.map((e, i) => ({
    id: i, type: 'rent', title: e.jours < 0 ? 'Loyer en retard' : 'Prochain loyer', description: e.logement,
    date: dateEcheance(e.echeance).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }), daysUntil: e.jours,
  }));

  const recentPayments = (stats as any)?.recentPayments || [];

  return (
    <motion.div 
      className="space-y-8 max-w-[1600px] mx-auto"
      variants={containerVariants}
      initial="hidden"
      animate="visible"
    >
      {/* Header Section */}
      <motion.div variants={itemVariants} className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div>
          <h1 className="text-3xl font-extrabold text-base-content tracking-tight">
            {user?.nom || 'Locataire'}
          </h1>
          <p className="text-base-content/60 font-medium mt-1">
            Bonjour {user?.nom || 'Locataire'}, bienvenue chez vous.
          </p>
        </div>
        
        <div className="flex items-center gap-3">
             {/* La cloche de notifications est dans l'en-tête du layout (une seule cloche) */}
             <div className="text-right hidden md:block">
                <p className="text-xs text-base-content/50 font-semibold uppercase tracking-wider">Mon Logement</p>
                <p className="font-bold text-base-content/90">{nomLogement}</p>
             </div>
        </div>
      </motion.div>


      <motion.div variants={itemVariants}>
        <BandeauLoyer echeances={echeances} bailActif={statutContrat === 'actif'} />
      </motion.div>

      {/* KPI Grid */}
      <motion.div 
        className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6"
        variants={itemVariants}
      >
        <KPICard 
          icon={Wallet} 
          label="Loyer Mensuel" 
          value={formatCurrency(loyerMensuel)} 
          color="teal"
        />
        <KPICard 
          icon={FileText} 
          label="Statut du Bail" 
          value={statutContrat === 'actif' ? 'Actif' : 'Inactif'} 
          color="green" 
          trend={{ value: "Valide", label: "Contrat en cours", positive: true }}
        />
        <KPICard 
          icon={Calendar} 
          label="Prochaine Échéance" 
          value={prochaine ? dateEcheance(prochaine.echeance).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : 'Aucune'}
          color="teal" 
          trend={prochaine && (prochaine.jours < 0
            ? { value: `${-prochaine.jours} j`, label: 'de retard', positive: false }
            : { value: `J-${prochaine.jours}`, label: 'avant échéance', positive: prochaine.jours > 5 })}
        />
         <KPICard 
          icon={AlertCircle} 
          label="Incidents" 
          value="0" 
          color="pink" 
          trend={{ value: "R.A.S.", label: "Tout est calme", positive: true }}
        />
      </motion.div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-8">
        
        {/* Left Column (Info & History) */}
        <div className="xl:col-span-2 space-y-8">
             {/* Info Logement Card — cible de l'entrée de menu « Mon Logement » (#logement) */}
             <motion.div variants={itemVariants} id="logement" className="scroll-mt-4">
                <div className="bg-base-100 rounded-2xl p-6 shadow-lg border border-base-200 flex flex-col md:flex-row gap-6 items-start">
                     <div className="w-full md:w-1/3 rounded-xl overflow-hidden shadow-inner bg-gradient-to-br from-primary/5 to-primary/10 aspect-video md:aspect-square relative">
                        {(stats as any)?.photoLogement ? (
                            <img
                                src={(stats as any).photoLogement}
                                alt={nomLogement}
                                className="w-full h-full object-cover"
                            />
                        ) : (
                            <div className="absolute inset-0 flex items-center justify-center">
                                <Home size={48} className="text-primary/30" />
                            </div>
                        )}
                     </div>
                     <div className="flex-1 w-full space-y-4">
                         <div className="flex justify-between items-start">
                             <div>
                                <h3 className="text-xl font-bold text-base-content">{nomLogement}</h3>
                                <p className="text-base-content/60">{(stats as any)?.dateDebut ? `Depuis le ${new Date((stats as any).dateDebut).toLocaleDateString()}` : ''}</p>
                             </div>
                             <span className={`px-3 py-1 text-sm font-bold rounded-full ${statutContrat === 'actif' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                                 {statutContrat === 'actif' ? 'Bail actif' : 'Inactif'}
                             </span>
                         </div>
                         
                         <div className="grid grid-cols-2 gap-4 pt-4 border-t border-base-200">
                             <div>
                                 <p className="text-xs text-base-content/50 font-semibold uppercase">Bailleur</p>
                                 <p className="font-medium break-words">{(stats as any)?.bailleur || 'Non renseigné'}</p>
                             </div>
                              <div>
                                 <p className="text-xs text-base-content/50 font-semibold uppercase">Début du contrat</p>
                                 <p className="font-medium">{(stats as any)?.dateDebut ? new Date((stats as any).dateDebut).toLocaleDateString() : 'N/A'}</p>
                             </div>
                              <div>
                                 <p className="text-xs text-base-content/50 font-semibold uppercase">Caution Déposée</p>
                                 <p className="font-medium">{(stats as any)?.caution > 0 ? formatCurrency((stats as any).caution) : 'Non renseignée'}</p>
                             </div>
                              <div>
                                 <p className="text-xs text-base-content/50 font-semibold uppercase">Gestionnaire</p>
                                 <p className="font-medium">{(stats as any)?.gestionnaire || 'Non assigné'}</p>
                             </div>
                         </div>

                         <div className="flex gap-2 pt-4">
                           <Button variant="ghost" size="sm" className="flex-1">
                             <Phone size={16} className="mr-2" />
                             Appeler
                           </Button>
                           <Button variant="ghost" size="sm" className="flex-1">
                             <MessageSquare size={16} className="mr-2" />
                             Message
                           </Button>
                           <Button variant="ghost" size="sm" className="flex-1">
                             <Download size={16} className="mr-2" />
                             Bail PDF
                           </Button>
                         </div>
                     </div>
                </div>
             </motion.div>

            {/* Payment History Card */}
            <motion.div variants={itemVariants}>
                <div className="bg-base-100 rounded-2xl shadow-lg border border-base-200 overflow-hidden">
                    <div className="p-6 border-b border-base-200 flex justify-between items-center">
                        <h3 className="font-bold text-base-content/90">Historique des Paiements</h3>
                        <Button variant="ghost" className="btn-sm text-primary" onClick={() => navigate('/dashboard/finances')}>
                          Tout voir
                        </Button>
                    </div>
                    <div className="p-0">
                        {recentPayments.length > 0 ? recentPayments.map((paiement: any, idx: number) => (
                             <div key={idx} className="flex items-center justify-between p-4 px-6 hover:bg-base-200 border-b border-base-200 last:border-0 transition-colors">
                                <div className="flex items-center gap-4">
                                    <div className={`w-10 h-10 rounded-full flex items-center justify-center ${
                                      paiement.status === 'paid' ? 'bg-green-50' : 'bg-orange-50'
                                    }`}>
                                        <CheckCircle2 size={18} className={
                                          paiement.status === 'paid' ? 'text-green-600' : 'text-orange-600'
                                        } />
                                    </div>
                                    <div>
                                        <p className="font-bold text-base-content/90">Loyer {paiement.month}</p>
                                        <p className="text-xs text-base-content/50">{new Date(paiement.date).toLocaleDateString()} • {paiement.method || 'Virement'}</p>
                                    </div>
                                </div>
                                <div className="text-right">
                                    <p className="font-bold text-base-content">{formatCurrency(paiement.amount)}</p>
                                    <span className={`inline-block px-2 py-0.5 text-[10px] font-bold rounded-md uppercase tracking-wide ${
                                      paiement.status === 'paid' 
                                        ? 'bg-green-100 text-green-700' 
                                        : 'bg-orange-100 text-orange-700'
                                    }`}>
                                      {paiement.status === 'paid' ? 'Payé' : 'En attente'}
                                    </span>
                                </div>
                            </div>
                        )) : (
                            <p className="text-center py-8 text-base-content/60">Aucun paiement récent.</p>
                        )}
                    </div>
                </div>
            </motion.div>
        </div>

        {/* Right Column */}
        <div className="space-y-8">
            
             {/* Quick Actions */}
             <motion.div variants={itemVariants}>
                <div className="bg-base-100 rounded-2xl p-6 shadow-lg border border-base-200">
                    <h3 className="font-bold text-base-content/90 mb-4">Mes Démarches</h3>
                    <QuickActions userType="locataire" />
                </div>
            </motion.div>

             {/* Upcoming Events */}
            <motion.div variants={itemVariants}>
                <div className="bg-base-100 rounded-2xl p-6 shadow-lg border border-base-200">
                    <h3 className="font-bold text-base-content/90 mb-4">À Venir</h3>
                    <UpcomingEvents events={upcomingEvents} userType="locataire" />
                </div>
            </motion.div>

            {/* Recent Activity Timeline */}
             <motion.div variants={itemVariants}>
                <div className="bg-base-100 rounded-2xl p-6 shadow-lg border border-base-200">
                    <h3 className="font-bold text-base-content/90 mb-4">Journal</h3>
                    <ActivityFeed activities={activities} />
                </div>
            </motion.div>

        </div>

      </div>
    </motion.div>
  );
};

export default LocataireDashboard;