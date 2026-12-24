// frontend/src/layout/ProprietaireLayout.tsx
// Layout dédié au rôle "proprietaire" — mode observateur lecture seule.
// Sidebar simplifiée, bannière contextuelle, pas d'actions d'écriture exposées.

import React, { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
    LayoutDashboard, Building2, Users, Wallet, FileText,
    FolderOpen, BarChart3, Bell, Settings, LogOut,
    Eye, ChevronRight, Menu, X, UserCog, Receipt, Globe
} from 'lucide-react';
import { useUser } from '../contexts/UserContext';
import { getAlerts } from '../api/alertApi';
import { useMobile } from '../hooks/useMobile';
import { useTranslation } from 'react-i18next';
import ConfirmModal from '../components/ui/ConfirmModal';
import { BRANDING } from '../config/branding';
import { pickActiveIndex, resolveBreadcrumb, type Crumb } from '../components/layout/navMatching';

interface ProprietaireLayoutProps {
    children: React.ReactNode;
    onLogout: () => void;
}

// `label` contient une clé i18n, traduite au rendu via t(item.label).
const NAV_ITEMS = [
    { icon: LayoutDashboard, label: 'nav.vueDensemble', path: '/dashboard/proprietaire' },
    { icon: Building2,       label: 'nav.mesBiens',     path: '/dashboard/biens' },
    { icon: Users,           label: 'nav.locataires',   path: '/dashboard/locataires' },
    { icon: Wallet,          label: 'nav.financesItem', path: '/dashboard/finances' },
    { icon: FileText,        label: 'nav.contrats',     path: '/dashboard/contrats' },
    { icon: FolderOpen,      label: 'nav.documents',    path: '/dashboard/documents' },
    { icon: Receipt,         label: 'nav.quittances',   path: '/dashboard/quittances' },
    { icon: BarChart3,       label: 'nav.rapports',     path: '/dashboard/rapports' },
];

const BOTTOM_ITEMS = [
    { icon: Bell,     label: 'nav.alertes',    path: '/dashboard/alertes' },
    { icon: Settings, label: 'nav.parametres', path: '/dashboard/parametres' },
    { icon: UserCog,  label: 'nav.monProfil',  path: '/dashboard/mon-compte' },
];

const ProprietaireLayout: React.FC<ProprietaireLayoutProps> = ({ children, onLogout }) => {
    const location = useLocation();
    const navigate = useNavigate();
    const isMobile = useMobile();
    const { t } = useTranslation();
    const [sidebarOpen, setSidebarOpen] = useState(!isMobile);
    // Profil déjà chargé par UserProvider : pas de second appel /auth/profile (T-128).
    // Sans profil, UserSpecificLayout renvoie déjà vers l'accueil avant d'afficher cette mise en page.
    const { user: userProfile } = useUser() as { user: any };
    const [alertsCount, setAlertsCount] = useState(0);
    const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
    const [gestionnaireName, setGestionnaireName] = useState<string>('');

    useEffect(() => { setSidebarOpen(!isMobile); }, [isMobile]);

    useEffect(() => {
        getAlerts().then(({ alerts }) => setAlertsCount(alerts.length)).catch(() => {});
    }, []);

    // Même règle que les autres layouts : un seul élément actif (meilleure correspondance avec l'URL).
    const allItems = [...NAV_ITEMS, ...BOTTOM_ITEMS];
    const activeIndex = pickActiveIndex(allItems.map(i => i.path), location.pathname, location.hash);
    const crumbs = resolveBreadcrumb(
        allItems.map(i => ({ path: i.path, label: t(i.label) })), location.pathname, location.hash, t, true,
    );

    const handleLogout = () => {
        onLogout();
        navigate('/login');
    };

    const Sidebar = (
        <div className={`
            fixed inset-y-0 left-0 z-40 flex flex-col
            bg-base-100 border-r border-base-200 shadow-xl
            transition-all duration-300 ease-in-out
            ${sidebarOpen ? 'w-64' : 'w-0 overflow-hidden'}
        `}>
            {/* Logo & Close */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-base-200">
                <Link to="/dashboard" aria-label={t('nav.tableauDeBord')} onClick={() => isMobile && setSidebarOpen(false)}>
                    <img src={BRANDING.logos.icon} alt={BRANDING.name} className="h-14 w-14 object-contain" />
                </Link>
                {isMobile && (
                    <button onClick={() => setSidebarOpen(false)} className="btn btn-ghost btn-xs btn-circle">
                        <X size={16} />
                    </button>
                )}
            </div>

            {/* Vue propriétaire badge */}
            <div className="mx-3 mt-3 mb-1 px-3 py-2 bg-accent-soft rounded-xl border border-base-300">
                <div className="flex items-center gap-2">
                    <Eye size={13} className="text-secondary shrink-0" />
                    <div>
                        <p className="text-xs font-semibold text-primary">{t('layout.consultationMode')}</p>
                        <p className="text-[10px] text-base-content/70 leading-tight">{t('layout.managedBy', { name: gestionnaireName || t('layout.yourManager') })}</p>
                    </div>
                </div>
            </div>

            {/* Nav items */}
            <nav className="flex-1 px-3 py-3 space-y-0.5 overflow-y-auto">
                {NAV_ITEMS.map(({ icon: Icon, label, path }, i) => {
                    const active = i === activeIndex;
                    return (
                        <Link
                            key={path}
                            to={path}
                            aria-current={active ? 'page' : undefined}
                            onClick={() => isMobile && setSidebarOpen(false)}
                            className={`
                                flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium
                                transition-all duration-150 group
                                ${active
                                    ? 'bg-primary text-primary-content shadow-md shadow-primary/20'
                                    : 'text-base-content/70 hover:bg-base-200 hover:text-base-content'
                                }
                            `}
                        >
                            <Icon size={18} className={active ? 'text-primary-content' : 'text-base-content/50 group-hover:text-base-content'} />
                            <span className="flex-1">{t(label)}</span>
                            {active && <ChevronRight size={14} className="text-primary-content/70" />}
                        </Link>
                    );
                })}
            </nav>

            {/* Bottom section */}
            <div className="px-3 py-3 border-t border-base-200 space-y-0.5">
                {BOTTOM_ITEMS.map(({ icon: Icon, label, path }, i) => {
                    const active = NAV_ITEMS.length + i === activeIndex;
                    return (
                        <Link
                            key={path}
                            to={path}
                            aria-current={active ? 'page' : undefined}
                            onClick={() => isMobile && setSidebarOpen(false)}
                            className={`
                                flex items-center gap-3 px-3 py-2 rounded-xl text-sm font-medium
                                transition-all duration-150 group relative
                                ${active ? 'bg-base-200 text-base-content' : 'text-base-content/60 hover:bg-base-200 hover:text-base-content'}
                            `}
                        >
                            <Icon size={17} className="text-base-content/50 group-hover:text-base-content" />
                            <span>{t(label)}</span>
                            {label === 'nav.alertes' && alertsCount > 0 && (
                                <span className="ml-auto bg-error text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">
                                    {alertsCount}
                                </span>
                            )}
                        </Link>
                    );
                })}

                {/* Hors de BOTTOM_ITEMS : ce lien sort du tableau de bord (pas d'état actif ni de fil d'Ariane) */}
                <Link
                    to="/"
                    className="flex items-center gap-3 px-3 py-2 rounded-xl text-sm font-medium transition-all duration-150 group text-base-content/60 hover:bg-base-200 hover:text-base-content"
                >
                    <Globe size={17} className="text-base-content/50 group-hover:text-base-content" />
                    <span>{t('header.viewSite')}</span>
                </Link>

                {/* User card */}
                <div className="mt-2 pt-2 border-t border-base-200">
                    <div className="flex items-center gap-3 px-3 py-2">
                        <div className="w-8 h-8 rounded-full bg-accent-soft flex items-center justify-center text-primary font-bold text-sm shrink-0">
                            {userProfile?.nom?.charAt(0)?.toUpperCase() || 'P'}
                        </div>
                        <div className="flex-1 min-w-0">
                            <p className="text-sm font-semibold text-base-content truncate">{userProfile?.nom || 'Propriétaire'}</p>
                            <p className="text-[11px] text-base-content/50 truncate">{userProfile?.email}</p>
                        </div>
                        <button
                            onClick={() => setShowLogoutConfirm(true)}
                            className="btn btn-ghost btn-xs btn-circle text-base-content/40 hover:text-error"
                            title="Se déconnecter"
                        >
                            <LogOut size={15} />
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );

    return (
        <div className="flex h-screen bg-base-200/40 font-sans overflow-hidden">
            {/* Sidebar */}
            {Sidebar}

            {/* Mobile overlay */}
            {isMobile && sidebarOpen && (
                <div
                    className="fixed inset-0 z-30 bg-black/30 backdrop-blur-sm"
                    onClick={() => setSidebarOpen(false)}
                />
            )}

            {/* Main content */}
            <div className={`flex-1 flex flex-col h-full overflow-hidden transition-all duration-300 ${sidebarOpen && !isMobile ? 'ml-64' : 'ml-0'}`}>

                {/* Top header */}
                <header className="h-14 bg-base-100 border-b border-base-200 flex items-center justify-between px-4 shrink-0 shadow-sm">
                    <div className="flex items-center gap-3">
                        <button
                            onClick={() => setSidebarOpen(!sidebarOpen)}
                            className="btn btn-ghost btn-sm btn-circle"
                        >
                            <Menu size={18} />
                        </button>

                        {/* Breadcrumb */}
                        <div className="hidden md:flex items-center gap-1 text-sm text-base-content/50">
                            <span>{t('layout.ownerPortal')}</span>
                            <ChevronRight size={14} />
                            {(crumbs.length ? crumbs : [{ label: t('nav.bureau') }]).map((crumb: Crumb, i) => (
                                <React.Fragment key={i}>
                                    {i > 0 && <ChevronRight size={14} />}
                                    {crumb.to ? (
                                        <Link to={crumb.to} className="hover:text-primary">{crumb.label}</Link>
                                    ) : (
                                        <span aria-current="page" className="text-base-content font-medium">{crumb.label}</span>
                                    )}
                                </React.Fragment>
                            ))}
                        </div>
                    </div>

                    {/* Right side — readonly badge + alerts */}
                    <div className="flex items-center gap-2">
                        <div className="hidden sm:flex items-center gap-1.5 bg-amber-50 border border-amber-200 text-amber-700 text-xs font-semibold px-3 py-1.5 rounded-full">
                            <Eye size={12} />
                            <span>{t('layout.readOnly')}</span>
                        </div>

                        {alertsCount > 0 && (
                            <Link to="/dashboard/alertes" className="btn btn-ghost btn-sm btn-circle relative">
                                <Bell size={18} />
                                <span className="absolute top-0.5 right-0.5 w-4 h-4 bg-error text-white text-[9px] font-bold rounded-full flex items-center justify-center">
                                    {alertsCount > 9 ? '9+' : alertsCount}
                                </span>
                            </Link>
                        )}

                        <Link to="/dashboard/mon-compte" className="flex items-center gap-2 hover:bg-base-200 rounded-xl px-2 py-1.5 transition-colors">
                            <div className="w-7 h-7 rounded-full bg-accent-soft flex items-center justify-center text-primary font-bold text-xs">
                                {userProfile?.nom?.charAt(0)?.toUpperCase() || 'P'}
                            </div>
                            <span className="hidden md:block text-sm font-medium text-base-content/80">{userProfile?.nom}</span>
                        </Link>
                    </div>
                </header>

                {/* Page content */}
                <main className="flex-1 overflow-y-auto p-4 md:p-6 lg:p-8 scrollbar-thin scrollbar-thumb-base-300">
                    {/* Fondu d'entrée sans animation de sortie : avec AnimatePresence mode="wait", le bloc sortant
                        affichait déjà la nouvelle page, qui démarrait deux fois (requêtes en double). Voir DashboardLayout. */}
                    <motion.div
                        key={location.pathname}
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.15, ease: 'easeOut' }}
                        className="max-w-[1600px] mx-auto"
                    >
                        {children}
                    </motion.div>
                </main>
            </div>

            <ConfirmModal
                isOpen={showLogoutConfirm}
                onConfirm={handleLogout}
                onClose={() => setShowLogoutConfirm(false)}
                title={t('common.logoutTitle')}
                message={t('common.logoutMessage')}
                confirmLabel={t('common.logoutConfirm')}
                icon={LogOut}
            />
        </div>
    );
};

export default ProprietaireLayout;
