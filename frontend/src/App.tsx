// frontend/src/App.tsx
import React, { Suspense, useEffect, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { isAdminHost, showAdminArea } from './utils/adminHost';
import { Toaster } from 'react-hot-toast';
import { MotionConfig } from 'framer-motion';
import { GoogleOAuthProvider } from '@react-oauth/google';
import RouteProtection from './components/RouteProtection';
import { getToken, logoutUser, sessionValide } from './api/authApi';
import { UserProvider } from './contexts/UserContext';
import AdminLayout from './layout/AdminLayout';
import UserSpecificLayout from './layout/UserSpecificLayout';
import MaintenanceWrapper from './components/MaintenanceWrapper';
import CguGate from './components/CguGate';
import CookieConsentBanner from './components/CookieConsentBanner';
import { lazyWithReload } from './utils/lazyWithReload';

// Auth & onboarding
const LoginForm = lazyWithReload(() => import('./components/LoginForm'));
const SignupForm = lazyWithReload(() => import('./components/SignupForm'));
const ForgotPassword = lazyWithReload(() => import('./pages/ForgotPassword'));
const ResetPassword = lazyWithReload(() => import('./pages/ResetPassword'));
const CompleteProfile = lazyWithReload(() => import('./pages/CompleteProfile'));
const AcceptInvite = lazyWithReload(() => import('./pages/AcceptInvite'));
const TeamInvite = lazyWithReload(() => import('./pages/TeamInvite'));
const VerifyEmail = lazyWithReload(() => import('./pages/VerifyEmail'));
const InvitationPage = lazyWithReload(() => import('./pages/public/InvitationPage'));
const Maintenance = lazyWithReload(() => import('./pages/Maintenance'));
const EmergencyDisablePage = lazyWithReload(() => import('./pages/EmergencyDisablePage'));

// Home & marketing
const HomePage = lazyWithReload(() => import('./HomePage'));
const FonctionnalitesPage = lazyWithReload(() => import('./pages/public/FonctionnalitesPage'));
const GestionnaireProprietairePage = lazyWithReload(() => import('./pages/public/GestionnaireProprietairePage'));
const LocatairePublicPage = lazyWithReload(() => import('./pages/public/LocatairePublicPage'));
const ModulesTransversesPage = lazyWithReload(() => import('./pages/public/ModulesTransversesPage'));
const AboutPage = lazyWithReload(() => import('./pages/public/AboutPage'));
const BiensPublicsPage = lazyWithReload(() => import('./pages/public/BiensPublicsPage'));
const BienPublicPage = lazyWithReload(() => import('./pages/public/BienPublicPage'));
const CguPage = lazyWithReload(() => import('./pages/public/CguPage'));
const CgvPage = lazyWithReload(() => import('./pages/public/CgvPage'));
const MentionsLegalesPage = lazyWithReload(() => import('./pages/public/MentionsLegalesPage'));
const ConditionsReservationPage = lazyWithReload(() => import('./pages/public/ConditionsReservationPage'));
const PublicReservation = lazyWithReload(() => import('./pages/public/PublicReservation'));

// Admin pages
const AdminDashboard = lazyWithReload(() => import('./pages/admin/AdminDashboard'));
const AdminAccounts = lazyWithReload(() => import('./pages/admin/AdminAccounts'));
const AdminBilling = lazyWithReload(() => import('./pages/admin/AdminBilling'));
const AdminAuditLogs = lazyWithReload(() => import('./pages/admin/AdminAuditLogs'));
const AdminSettings = lazyWithReload(() => import('./pages/admin/AdminSettings'));
const NotFound = lazyWithReload(() => import('./pages/NotFound'));

// Dashboard redirects & rôles
const UserDashboardRedirect = lazyWithReload(() => import('./pages/UserDashboardRedirect'));
const LocataireDashboard = lazyWithReload(() => import('./pages/LocataireDashboard'));
const ProprietaireDashboard = lazyWithReload(() => import('./pages/ProprietaireDashboard'));
const GestionnaireDashboard = lazyWithReload(() => import('./pages/GestionnaireDashboard'));

// Dashboard pages
const MonCompte = lazyWithReload(() => import('./pages/MonCompte'));
const Biens = lazyWithReload(() => import('./pages/Biens'));
const Locataires = lazyWithReload(() => import('./pages/Locataires'));
const LocataireDetails = lazyWithReload(() => import('./pages/LocataireDetails'));
const Contrats = lazyWithReload(() => import('./pages/Contrats'));
const Finances = lazyWithReload(() => import('./pages/Finances'));
const Interventions = lazyWithReload(() => import('./pages/Interventions'));
const Parametres = lazyWithReload(() => import('./pages/Parametres'));
const Rapports = lazyWithReload(() => import('./pages/Rapports'));
const Alertes = lazyWithReload(() => import('./pages/Alertes'));
const MobileMoney = lazyWithReload(() => import('./pages/MobileMoney'));
const Quittances = lazyWithReload(() => import('./pages/Quittances'));
const Proprietaires = lazyWithReload(() => import('./pages/Proprietaires'));
const Documents = lazyWithReload(() => import('./pages/Documents'));
const CalendrierPage = lazyWithReload(() => import('./pages/CalendrierPage'));
const Locations = lazyWithReload(() => import('./pages/Locations'));
const LocationDetails = lazyWithReload(() => import('./pages/LocationDetails'));
const Relances = lazyWithReload(() => import('./pages/Relances'));
const ReservationsList = lazyWithReload(() => import('./pages/ReservationsList'));
const InventoriesList = lazyWithReload(() => import('./pages/InventoriesList'));
const InventoryForm = lazyWithReload(() => import('./pages/InventoryForm'));
const Corbeille = lazyWithReload(() => import('./pages/Corbeille'));
const InventoryDetails = lazyWithReload(() => import('./pages/InventoryDetails'));
const InventorySignature = lazyWithReload(() => import('./pages/InventorySignature'));
const EdlList = lazyWithReload(() => import('./pages/EdlList'));
const EdlCreate = lazyWithReload(() => import('./pages/EdlCreate'));
const EdlDetails = lazyWithReload(() => import('./pages/EdlDetails'));
const EdlSignature = lazyWithReload(() => import('./pages/EdlSignature'));
const EdlCompare = lazyWithReload(() => import('./pages/EdlCompare'));
const Pricing = lazyWithReload(() => import('./pages/Pricing'));
const Carnet = lazyWithReload(() => import('./pages/Carnet'));
const TasksPage = lazyWithReload(() => import('./pages/TasksPage'));
const TenantPayments = lazyWithReload(() => import('./pages/TenantPayments'));

// Spinner plein écran — utilisé à la toute première navigation
const PageLoader: React.FC = () => (
  <div className="min-h-screen flex items-center justify-center bg-gray-50">
    <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-indigo-600" />
  </div>
);

// Spinner compact — utilisé dans les layouts (sidebar reste visible)
const ContentLoader: React.FC = () => (
  <div className="flex flex-1 items-center justify-center p-12">
    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600" />
  </div>
);

const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const token = getToken();
  if (!token) {
    // Sur le sous-domaine admin, « / » n'existe pas (la barrière renvoie vers /admin) : renvoyer
    // vers « / » créerait une boucle infinie ; l'équipe non connectée va donc droit à /login.
    return <Navigate to={isAdminHost ? '/login' : '/'} replace />;
  }
  return <CguGate>{children}</CguGate>;
};

const LoginFormWithNavigation: React.FC = () => {
  const navigate = useNavigate();
  // Déjà connecté : on entre directement, sans redemander le mot de passe.
  const [verification, setVerification] = useState(() => !!getToken());
  useEffect(() => {
    if (!getToken()) return;
    let annule = false;
    sessionValide().then((ok) => {
      if (annule) return;
      if (ok) navigate('/dashboard', { replace: true });
      else setVerification(false);
    });
    return () => { annule = true; };
  }, [navigate]);
  if (verification) return <PageLoader />;
  return (
    <LoginForm
      onLoginSuccess={() => navigate('/dashboard')}
      onGoBackToHome={() => navigate('/')}
      onNavigateToSignup={() => navigate('/signup')}
    />
  );
};

const SignupFormWithNavigation: React.FC = () => {
  const navigate = useNavigate();
  return (
    <SignupForm
      onSignupSuccess={() => navigate('/login')}
      onGoBackToHome={() => navigate('/')}
      onNavigateToLogin={() => navigate('/login')}
    />
  );
};

// Sous-domaine admin : seules les pages de l'équipe y existent ; toute autre adresse
// (accueil, pages marketing, inscription…) renvoie vers le panel.
const ADMIN_HOST_PATHS = ['/admin', '/login', '/forgot-password', '/reset-password', '/invitation-equipe', '/maintenance'];
const AdminHostGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { pathname } = useLocation();
  if (isAdminHost && !ADMIN_HOST_PATHS.some((p) => pathname === p || pathname.startsWith(p + '/'))) {
    return <Navigate to="/admin" replace />;
  }
  return <>{children}</>;
};

const AncienLienBiens = () => <Navigate to={`/biens-disponibles${useLocation().search}`} replace />;

const App: React.FC = () => {
  const handleLogout = () => {
    logoutUser();
  };

  return (
    <GoogleOAuthProvider clientId={import.meta.env.VITE_GOOGLE_CLIENT_ID || ''}>
      {/* Préférence OS « réduire les animations » respectée par tous les composants framer-motion
          (auparavant seul le menu latéral l'était, T-045). Ne rend aucun élément DOM (T-054a) */}
      <MotionConfig reducedMotion="user">
      <Router>
        <Toaster position="top-center" toastOptions={{ duration: 4000, className: 'text-sm font-medium' }} />
        <CookieConsentBanner />
        <MaintenanceWrapper>
          <Suspense fallback={<PageLoader />}>
            <AdminHostGate>
            <Routes>
            {/* Routes publiques */}
            <Route path="/" element={<HomePage />} />
            <Route path="/login" element={<LoginFormWithNavigation />} />
            <Route path="/signup" element={<SignupFormWithNavigation />} />
            <Route path="/verify-email" element={<VerifyEmail />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password/:token" element={<ResetPassword />} />
            <Route path="/complete-profile" element={<CompleteProfile />} />
            <Route path="/accept-invite" element={<AcceptInvite />} />
            {showAdminArea && <Route path="/invitation-equipe" element={<TeamInvite />} />}
            <Route path="/invitation/:token" element={<InvitationPage />} />

            {/* Pages marketing publiques */}
            <Route path="/fonctionnalites" element={<FonctionnalitesPage />} />
            <Route path="/fonctionnalites/gestionnaire" element={<GestionnaireProprietairePage />} />
            <Route path="/fonctionnalites/locataire" element={<LocatairePublicPage />} />
            <Route path="/fonctionnalites/modules" element={<ModulesTransversesPage />} />
            <Route path="/a-propos" element={<AboutPage />} />
            <Route path="/biens-disponibles" element={<BiensPublicsPage />} />
            <Route path="/biens-disponibles/:id" element={<BienPublicPage />} />
            {/* Ancienne adresse des liens partagés (T-153) : sans elle, ils menaient à une page introuvable */}
            <Route path="/biens" element={<AncienLienBiens />} />
            <Route path="/cgu" element={<CguPage />} />
            <Route path="/cgv" element={<CgvPage />} />
            <Route path="/mentions-legales" element={<MentionsLegalesPage />} />
            <Route path="/conditions-reservation" element={<ConditionsReservationPage />} />

            {/* Page de maintenance + accès d'urgence */}
            <Route path="/maintenance" element={<Maintenance />} />
            <Route path="/maintenance/emergency" element={<EmergencyDisablePage />} />

            {/* Public Reservation */}
            <Route path="/reserver/:lotId" element={<PublicReservation />} />

            {/* Routes protégées - ADMIN (absentes du site public quand le sous-domaine admin est activé) */}
            {showAdminArea && (
            <Route
              path="/admin/*"
              element={
                <ProtectedRoute>
                  <UserProvider>
                    <RouteProtection allowedUserTypes={['admin']} allowedRoles={['admin', 'direction']}>
                      <AdminLayout onLogout={handleLogout}>
                        <Suspense fallback={<ContentLoader />}>
                          <Routes>
                            <Route index element={<AdminDashboard />} />
                            {/* Structure en 5 rubriques (T-135) */}
                            <Route path="comptes" element={<AdminAccounts />} />
                            <Route path="abonnements" element={<AdminBilling />} />
                            <Route path="activite" element={<AdminAuditLogs />} />
                            <Route path="plateforme" element={<RouteProtection allowedUserTypes={['admin']} allowedRoles={['admin']} deniedRedirect="/admin"><AdminSettings /></RouteProtection>} />
                            {/* Anciennes adresses (favoris, liens) : redirigées vers leur nouvelle rubrique */}
                            <Route path="users" element={<Navigate to="/admin/comptes" replace />} />
                            <Route path="agencies" element={<Navigate to="/admin/comptes?tab=agences" replace />} />
                            <Route path="subscriptions" element={<Navigate to="/admin/abonnements" replace />} />
                            <Route path="finances" element={<Navigate to="/admin/abonnements?tab=revenus" replace />} />
                            <Route path="logs" element={<Navigate to="/admin/activite" replace />} />
                            <Route path="settings" element={<Navigate to="/admin/plateforme" replace />} />
                            <Route path="*" element={<Navigate to="/admin" replace />} />
                          </Routes>
                        </Suspense>
                      </AdminLayout>
                    </RouteProtection>
                  </UserProvider>
                </ProtectedRoute>
              }
            />
            )}

            {/* Routes protégées - DASHBOARD */}
            <Route
              path="/dashboard/*"
              element={
                <ProtectedRoute>
                  <UserProvider>
                    <UserSpecificLayout onLogout={handleLogout}>
                      <Suspense fallback={<ContentLoader />}>
                        <Routes>
                          <Route index element={<UserDashboardRedirect />} />
                          <Route path="mon-compte" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire', 'locataire']} children={<MonCompte />} />} />
                          <Route path="biens" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire']} children={<Biens />} />} />
                          <Route path="locataires" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire']} children={<Locataires />} />} />
                          <Route path="locataires/:id" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire']} children={<LocataireDetails />} />} />
                          <Route path="calendrier" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire']} children={<CalendrierPage />} />} />
                          <Route path="locations" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire']} children={<Locations />} />} />
                          <Route path="locations/:id" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire']} children={<LocationDetails />} />} />
                          <Route path="reservations" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire']} children={<ReservationsList />} />} />
                          <Route path="inventories" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire']} children={<InventoriesList />} />} />
                          <Route path="inventaires" element={<Navigate to="/dashboard/inventories" replace />} />
                          {/* Routes d'écriture — gestionnaire uniquement */}
                          <Route path="inventories/new" element={<RouteProtection allowedUserTypes={['gestionnaire']} children={<InventoryForm />} />} />
                          <Route path="inventaires/new" element={<Navigate to="/dashboard/inventories/new" replace />} />
                          <Route path="inventories/:id/edit" element={<RouteProtection allowedUserTypes={['gestionnaire']} children={<InventoryForm />} />} />
                          <Route path="inventories/:id/signer" element={<RouteProtection allowedUserTypes={['gestionnaire']} children={<InventorySignature />} />} />
                          {/* Routes de consultation — gestionnaire + proprietaire (lecture) */}
                          <Route path="inventories/:id" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire']} children={<InventoryDetails />} />} />
                          <Route path="etats-des-lieux" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire']} children={<EdlList />} />} />
                          <Route path="etats-des-lieux/nouveau" element={<RouteProtection allowedUserTypes={['gestionnaire']} children={<EdlCreate />} />} />
                          <Route path="etats-des-lieux/:id" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire']} children={<EdlDetails />} />} />
                          <Route path="etats-des-lieux/:id/signer" element={<RouteProtection allowedUserTypes={['gestionnaire']} children={<EdlSignature />} />} />
                          <Route path="etats-des-lieux/compare/:idEntree/:idSortie" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire']} children={<EdlCompare />} />} />
                          <Route path="contrats" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire', 'locataire']} children={<Contrats />} />} />
                          <Route path="documents" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire', 'locataire']} children={<Documents />} />} />
                          <Route path="carnet" element={<RouteProtection allowedUserTypes={['gestionnaire', 'admin']} children={<Carnet />} />} />
                          <Route path="tasks" element={<RouteProtection allowedUserTypes={['gestionnaire', 'admin']} children={<TasksPage />} />} />
                          <Route path="finances" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire', 'locataire']} children={<Finances />} />} />
                          <Route path="interventions" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire']} children={<Interventions />} />} />
                          <Route path="parametres" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire', 'locataire']} children={<Parametres />} />} />
                          <Route path="rapports" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire']} children={<Rapports />} />} />
                          {/* Audit & Sécurité déplacé dans l'espace admin (/admin/logs) — non accessible aux utilisateurs du dashboard */}
                          <Route path="alertes" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire', 'locataire']} children={<Alertes />} />} />
                          <Route path="mobile-money" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire']} children={<MobileMoney />} />} />
                          <Route path="quittances" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire', 'locataire']} children={<Quittances />} />} />
                          <Route path="relances" element={<RouteProtection allowedUserTypes={['gestionnaire']} children={<Relances />} />} />
                          <Route path="corbeille" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire']} children={<Corbeille />} />} />
                          <Route path="paiements-loyer" element={<RouteProtection allowedUserTypes={['locataire']} children={<TenantPayments />} />} />
                          <Route path="abonnement" element={<RouteProtection allowedUserTypes={['gestionnaire', 'proprietaire']} children={<Pricing />} />} />
                          <Route path="proprietaires" element={<RouteProtection allowedUserTypes={['gestionnaire']} children={<Proprietaires />} />} />
                          <Route path="locataire/*" element={<LocataireDashboard />} />
                          <Route path="proprietaire/*" element={<ProprietaireDashboard />} />
                          <Route path="gestionnaire/*" element={<GestionnaireDashboard />} />
                          <Route path="manager/*" element={<GestionnaireDashboard />} />
                        </Routes>
                      </Suspense>
                    </UserSpecificLayout>
                  </UserProvider>
                </ProtectedRoute>
              }
            />

            {/* Page 404 */}
            <Route path="*" element={<NotFound />} />
          </Routes>
            </AdminHostGate>
        </Suspense>
        </MaintenanceWrapper>
      </Router>
      </MotionConfig>
    </GoogleOAuthProvider>
  );
};

export default App;
