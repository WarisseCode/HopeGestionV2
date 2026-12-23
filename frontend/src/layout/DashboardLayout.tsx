import React, { useState, useEffect, lazy, Suspense } from 'react';
import { motion } from 'framer-motion';
import { useLocation } from 'react-router-dom';
import { useUser } from '../contexts/UserContext';
import { getAlerts } from '../api/alertApi';
import { getEtatAgent } from '../api/agentApi';
import Sidebar from '../components/layout/Sidebar';
import Header from '../components/layout/Header';
import BottomNav from '../components/layout/BottomNav';
import { useMobile } from '../hooks/useMobile';
import { useTranslation } from 'react-i18next';
import { buildDashboardMenu, buildAccountMenu } from '../components/layout/dashboardMenu';
import { resolveBreadcrumb } from '../components/layout/navMatching';

// Chargé à la première ouverture seulement : aucun poids pour les autres comptes.
const AssistantPanel = lazy(() => import('../components/assistant/AssistantPanel'));

interface DashboardLayoutProps {
  children: React.ReactNode;
  onLogout: () => void;
}

const DashboardLayout: React.FC<DashboardLayoutProps> = ({ children, onLogout }) => {
  const isMobile = useMobile();
  const [isSidebarOpen, setIsSidebarOpen] = useState(!isMobile);
  // Profil déjà chargé par UserProvider (UserSpecificLayout attend sa réponse avant d'afficher
  // cette mise en page) : plus de second appel /auth/profile à chaque ouverture (T-128).
  // Effet secondaire bienvenu : une modification du profil (refreshUser) se reflète aussi ici.
  const { user: userProfile } = useUser() as { user: any };
  const [alertsCount, setAlertsCount] = useState(0);
  // Hauteur de la BottomNav mobile (fixe) : réservée sous la zone de contenu pour qu'elle
  // ne recouvre jamais le bas du contenu scrollable (boutons d'action des formulaires).
  const [bottomNavHeight, setBottomNavHeight] = useState(0);
  const location = useLocation();
  const { t } = useTranslation();

  // Reset sidebar open state when mobile state changes
  useEffect(() => {
    setIsSidebarOpen(!isMobile);
  }, [isMobile]);

  useEffect(() => {
    // Fetch alerts count
    const fetchAlertsCount = async () => {
        try {
            const { alerts } = await getAlerts();
            setAlertsCount(alerts.length);
        } catch (error) {
            console.error('Error fetching alerts count', error);
        }
    };
    fetchAlertsCount();
  }, []);

  // Assistant IA : seulement pour un gestionnaire, et si l'admin l'a activé. En cas d'échec le
  // bouton n'apparaît pas ; le reste du tableau de bord n'en dépend jamais.
  const [assistant, setAssistant] = useState({ actif: false, monte: false, ouvert: false, restants: null as number | null });
  const isGestionnaire = userProfile?.role === 'gestionnaire';
  useEffect(() => {
    if (!isGestionnaire) return;
    let annule = false;
    getEtatAgent()
      .then(e => { if (!annule) setAssistant(a => ({ ...a, actif: e.actif, restants: e.restants ?? null })); })
      .catch(() => undefined);
    return () => { annule = true; };
  }, [isGestionnaire]);

  const toggleSidebar = () => setIsSidebarOpen(!isSidebarOpen);

  // Fil d'Ariane : libellés du menu latéral (même table que Sidebar), et non plus le slug d'URL
  const breadcrumb = resolveBreadcrumb(
    // Réglages du compte compris : ils ont quitté la navigation pour le menu « Mon compte » (T-070)
    [...buildDashboardMenu(userProfile, t).flatMap(g => g.items), ...buildAccountMenu(userProfile, t)]
      .map(i => ({ path: `/dashboard${i.path}`, label: i.label })),
    location.pathname,
    location.hash,
    t,
  );

  return (
    <div className="flex h-screen supports-[height:100dvh]:h-dvh bg-base-200/50 font-sans text-base-content overflow-hidden">
      
      {/* Sidebar Component */}
      <div id="onboarding-sidebar">
        <Sidebar 
          isOpen={isSidebarOpen} 
          toggleSidebar={toggleSidebar} 
          userProfile={userProfile} 
          onLogout={onLogout}
          alertsCount={alertsCount}
          isMobile={isMobile}
        />
      </div>
      
      {/* Mobile Bottom Nav */}
      {isMobile && (
        <BottomNav 
          toggleSidebar={() => setIsSidebarOpen(true)} // Always open on header click
          userProfile={userProfile}
          alertsCount={alertsCount}
          onHeightChange={setBottomNavHeight}
        />
      )}

      {/* Main Content Area */}
      <div
        className="flex-1 flex flex-col h-full overflow-hidden w-full relative"
        style={isMobile && bottomNavHeight > 0 ? { paddingBottom: bottomNavHeight } : undefined}
      >
        
        {/* Header Component */}
        <div id="onboarding-header">
          <Header 
              toggleSidebar={toggleSidebar}
              isSidebarOpen={isSidebarOpen}
              breadcrumb={breadcrumb}
              userProfile={userProfile}
              onLogout={onLogout}
              onOpenAssistant={isGestionnaire && assistant.actif ? () => setAssistant(a => ({ ...a, monte: true, ouvert: true })) : undefined}
          />
        </div>

        {/* Content Scroll Area */}
        <main 
          id="onboarding-main-content"
          className={`flex-1 overflow-y-auto p-4 md:p-6 lg:p-8 relative scrollbar-thin scrollbar-thumb-base-300`}
        >
           {/* Apparition en fondu à chaque changement de page, SANS animation de sortie.
               Avec AnimatePresence mode="wait", le bloc sortant affichait déjà la nouvelle
               page (children = routes, qui lisent l'URL courante) : chaque page démarrait
               deux fois et envoyait toutes ses requêtes en double, après 0,15 s d'attente. */}
           <motion.div
             key={location.pathname}
             initial={{ opacity: 0, y: 10 }}
             animate={{ opacity: 1, y: 0 }}
             transition={{ duration: 0.15, ease: "easeOut" }}
             className="h-full max-w-[1600px] mx-auto"
           >
             {children}
           </motion.div>
        </main>

      </div>

      {/* Reste monté une fois ouvert : fermer le volet ou changer de page garde la réponse en cours */}
      {isGestionnaire && assistant.monte && (
        <Suspense fallback={null}>
          <AssistantPanel
            ouvert={assistant.ouvert}
            isMobile={isMobile}
            restants={assistant.restants}
            onRestants={restants => setAssistant(a => ({ ...a, restants }))}
            onClose={() => setAssistant(a => ({ ...a, ouvert: false }))}
          />
        </Suspense>
      )}
    </div>
  );
};

export default DashboardLayout;