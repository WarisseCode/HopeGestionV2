// frontend/src/components/RouteProtection.tsx
import React from 'react';
import { Navigate } from 'react-router-dom';
import { useUser } from '../contexts/UserContext';

interface RouteProtectionProps {
  allowedUserTypes: string[];
  /** Restreint en plus par rôle exact (ex. zone admin : ['admin','direction']). Optionnel : sans lui, comportement inchangé. */
  allowedRoles?: string[];
  /** Où renvoyer un utilisateur connecté mais non autorisé par `allowedRoles`. */
  deniedRedirect?: string;
  children: React.ReactNode;
}

const RouteProtection: React.FC<RouteProtectionProps> = ({ allowedUserTypes, allowedRoles, deniedRedirect, children }) => {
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

  let userType = user.userType;
  const isGuest = user.isGuest || user.role === 'guest';
  if (isGuest) userType = 'gestionnaire';

  // Rôle exact exigé : un compte dont le rôle a été changé garde parfois l'ancien user_type
  // 'admin' — ce contrôle l'empêche d'ouvrir l'espace admin avec un rôle qui ne le permet plus.
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to={deniedRedirect || '/dashboard'} replace />;
  }

  if (allowedUserTypes.includes(userType) || (user.role === 'admin' && allowedUserTypes.includes('admin'))) {
    return <>{children}</>;
  }

  // Rediriger vers l'espace approprié si l'accès est refusé
  const redirectTo =
    userType === 'locataire' ? '/dashboard/locataire' :
    userType === 'proprietaire' ? '/dashboard/proprietaire' :
    userType === 'gestionnaire' ? '/dashboard/gestionnaire' :
    '/dashboard';

  return <Navigate to={redirectTo} replace />;
};

export default RouteProtection;
