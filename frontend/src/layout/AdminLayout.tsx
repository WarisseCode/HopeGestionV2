// frontend/src/layout/AdminLayout.tsx
import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { 
  LayoutDashboard, 
  Users, 
  Settings, 
  Building,
  DollarSign,
  LogOut,
  Menu,
  X,
  ShieldAlert,
  Activity,
  Bell,
  CreditCard
} from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { getProfile } from '../api/authApi';

interface AdminLayoutProps {
  children: React.ReactNode;
  onLogout: () => void;
}

const AdminLayout: React.FC<AdminLayoutProps> = ({ children, onLogout }) => {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const [userProfile, setUserProfile] = useState<any>(null);
  const [notifCount, setNotifCount] = useState(0);
  const location = useLocation();

  React.useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth < 768;
      setIsMobile(mobile);
      setIsSidebarOpen(!mobile);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const fetchUserProfile = async () => {
      try {
        const profile = await getProfile();
        setUserProfile(profile.user);
      } catch (error) {
        console.error('Erreur lors de la récupération du profil:', error);
      }
    };
    fetchUserProfile();
  }, []);

  const toggleSidebar = () => setIsSidebarOpen(!isSidebarOpen);

  // Rôle « direction » : menu réduit, vocabulaire simple, pas de Configuration.
  // (Le serveur applique les mêmes limites : ce menu n'est qu'un confort.)
  const isDirection = userProfile?.role === 'direction';
  const allMenuItems = [
    { icon: <LayoutDashboard size={20} />, label: 'Tableau de bord', path: '/admin' },
    { icon: <Users size={20} />, label: 'Utilisateurs', path: '/admin/users' },
    { icon: <Building size={20} />, label: 'Agences', path: '/admin/agencies' },
    { icon: <DollarSign size={20} />, label: 'Finances', path: '/admin/finances' },
    { icon: <CreditCard size={20} />, label: 'Abonnements', path: '/admin/subscriptions' },
    { icon: <Activity size={20} />, label: isDirection ? 'Historique des actions' : 'Audit Logs', path: '/admin/logs' },
    { icon: <Settings size={20} />, label: 'Configuration', path: '/admin/settings' },
  ];
  const menuItems = isDirection ? allMenuItems.filter((i) => i.path !== '/admin/settings') : allMenuItems;

  const isActive = (path: string) => {
    if (path === '/admin') {
      return location.pathname === '/admin' || location.pathname === '/admin/';
    }
    return location.pathname.startsWith(path);
  };

  return (
    <div className="flex h-screen bg-base-200 font-sans text-base-content overflow-hidden">

      {/* Backdrop mobile */}
      {isMobile && isSidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-20 md:hidden"
          onClick={toggleSidebar}
          aria-hidden="true"
        />
      )}

      {/* Admin Sidebar - Distinctive Purple Theme */}
      <aside
        className={`bg-primary text-primary-content shadow-xl z-30 transition-all duration-300 ease-in-out flex flex-col
          ${isSidebarOpen ? 'w-64' : 'w-20'} 
          fixed md:relative h-full
        `}
      >
        {/* Logo Area */}
        <div className="h-16 flex items-center justify-between px-4 border-b border-primary-content/10 bg-primary-focus">
          {isSidebarOpen ? (
            <div className="flex items-center gap-2 font-bold text-xl">
              <ShieldAlert className="text-warning" />
              <span>{isDirection ? 'DIRECTION' : 'SUPER ADMIN'}</span>
            </div>
          ) : (
             <ShieldAlert className="mx-auto text-warning" />
          )}
          <button
            type="button"
            aria-label="Fermer le menu"
            onClick={toggleSidebar}
            className="p-1 rounded-lg hover:bg-primary-focus md:hidden"
          >
            <X size={20} />
          </button>
        </div>

        {/* User Profile */}
        <div className="p-4 border-b border-primary-content/10 flex items-center gap-3 bg-primary-focus/50">
            <div className="avatar placeholder">
              <div className="bg-warning text-warning-content rounded-full w-10 flex items-center justify-center">
                <span className="text-xs font-bold">{isDirection ? 'DI' : 'SA'}</span>
              </div>
            </div>
            {isSidebarOpen && (
                <div className="overflow-hidden">
                    <p className="font-semibold text-sm truncate">{userProfile?.nom || 'Admin'}</p>
                    <p className="text-xs opacity-70 truncate">{isDirection ? 'Direction' : 'Super Administrateur'}</p>
                </div>
            )}
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto py-4 px-2 space-y-1">
          {menuItems.map((item, index) => (
            <Link 
              key={index} 
              to={item.path} 
                className={`flex items-center gap-3 px-3 py-3 rounded-lg transition-all duration-200
                ${isActive(item.path) 
                  ? 'bg-base-100 text-primary font-bold shadow-md translate-x-1' 
                  : 'hover:bg-primary-focus text-primary-content/80 hover:text-primary-content hover:translate-x-1'
                }
                ${!isSidebarOpen && 'justify-center'}
              `}
            >
              {item.icon}
              {isSidebarOpen && <span className="font-medium text-sm">{item.label}</span>}
            </Link>
          ))}
        </nav>

        {/* Bottom Actions */}
        <div className="p-4 border-t border-primary-content/10 bg-primary-focus/30">
           <button
             type="button"
             onClick={onLogout}
             aria-label="Déconnexion"
             className={`flex items-center gap-3 px-3 py-2 rounded-lg text-primary-content hover:bg-error/20 hover:text-error w-full transition-colors
               ${!isSidebarOpen && 'justify-center'}
             `}
           >
             <LogOut size={20} />
             {isSidebarOpen && <span className="font-medium text-sm">Déconnexion</span>}
           </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col h-full overflow-hidden w-full relative">
        {/* Top Header */}
        <header className="h-16 bg-base-100 shadow-sm z-10 flex items-center justify-between px-4 md:px-8 border-b border-base-200">
            <div className="flex items-center gap-4">
                <button
                  type="button"
                  aria-label="Ouvrir le menu"
                  onClick={toggleSidebar}
                  className="p-2 rounded-lg hover:bg-base-200 text-base-content"
                >
                  <Menu size={24} />
                </button>
                <div className="hidden md:flex flex-col">
                  <span className="text-xs text-base-content/50 font-bold uppercase tracking-wider">Espace Administration</span>
                  <span className="font-bold text-lg text-primary">Vue Globale</span>
                </div>
            </div>

            <div className="flex items-center gap-4">
                <div className="indicator">
                    <Bell className="text-base-content/70" />
                    {notifCount > 0 && (
                        <span className="badge badge-xs badge-error indicator-item">{notifCount > 99 ? '99+' : notifCount}</span>
                    )}
                </div>
            </div>
        </header>

        {/* Content Scroll Area */}
        <main className="flex-1 overflow-y-auto p-4 md:p-8 relative bg-base-200/50">
           {/* Fondu d'entrée sans animation de sortie : avec AnimatePresence mode="wait", le bloc sortant
               affichait déjà la nouvelle page, qui démarrait deux fois (requêtes en double). Voir DashboardLayout. */}
           <motion.div
             key={location.pathname}
             initial={{ opacity: 0, y: 10 }}
             animate={{ opacity: 1, y: 0 }}
             transition={{ duration: 0.2 }}
             className="h-full"
           >
             {children}
           </motion.div>
        </main>
      </div>
    </div>
  );
};

export default AdminLayout;
