// frontend/src/pages/UserDashboardRedirect.tsx
import React from 'react';
import { Navigate } from 'react-router-dom';
import { useUser } from '../contexts/UserContext';
import { adminSeparated, isAdminHost, ADMIN_URL } from '../utils/adminHost';

const UserDashboardRedirect: React.FC = () => {
  const { user, loading } = useUser();

  if (loading) {
    return (
      <div className="flex justify-center items-center h-screen">
        <div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  const isGuest = user.isGuest || user.role === 'guest';

  if (user.role === 'admin' || user.role === 'direction') {
    // Sous-domaine admin activé : une session d'équipe restée sur le site public (ouverte avant
    // l'activation) est fermée ici, et la personne repart se connecter sur le panel.
    if (adminSeparated && !isAdminHost) {
      localStorage.removeItem('userToken');
      localStorage.removeItem('userRole');
      window.location.replace(`${ADMIN_URL}/login`);
      return null;
    }
    return <Navigate to="/admin" replace />;
  }
  // user_type 'admin' resté sur un compte dont le rôle a été retiré : pas d'accès au panel
  // (et surtout pas de boucle /dashboard → /admin → /dashboard).
  if (user.userType === 'admin') return <Navigate to="/dashboard/gestionnaire" replace />;
  // Inscription Google commencée mais type de compte pas encore choisi : on la termine.
  // Sans cela, « Mon espace » ramènerait à l'accueil sans explication.
  if (user.userType === 'pending') return <Navigate to="/complete-profile" replace />;
  if (isGuest) return <Navigate to="/dashboard/gestionnaire" replace />;
  if (user.userType === 'locataire') return <Navigate to="/dashboard/locataire" replace />;
  if (user.userType === 'proprietaire') return <Navigate to="/dashboard/proprietaire" replace />;
  if (user.userType === 'gestionnaire') return <Navigate to="/dashboard/gestionnaire" replace />;
  if (user.userType === 'manager') return <Navigate to="/dashboard/manager" replace />;

  return <Navigate to="/" replace />;
};

export default UserDashboardRedirect;
