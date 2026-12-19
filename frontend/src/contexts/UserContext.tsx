// frontend/src/contexts/UserContext.tsx
import React, { createContext, useContext, useState, useEffect } from 'react';
import type { ReactNode } from 'react';
import { getProfile, getToken } from '../api/authApi';
import { apiCall } from '../utils/apiUtils';
import { API_URL as BASE_URL } from '../config';
import i18n from '../i18n';

// Types
export interface UserProfile {
  id: number;
  nom: string;
  email: string;
  telephone?: string;
  userType: string;
  role: string;
  photo_url?: string;
  preferences?: any;
  isGuest?: boolean;
  permissions?: {
      // Biens Immobiliers
      biens_read: boolean;
      biens_write: boolean;
      // Locataires
      locataires_read: boolean;
      locataires_write: boolean;
      // Propriétaires
      owners_read: boolean;
      owners_write: boolean;
      // Comptabilité
      finance_read: boolean;
      finance_write: boolean;
      finance_validate: boolean;
      // Contrats
      contrats_read: boolean;
      contrats_write: boolean;
      // Documents
      documents_read: boolean;
      documents_write: boolean;
      // Utilisateurs
      users_read: boolean;
      users_write: boolean;
      // Global delete
      can_delete: boolean;
  };
}

export interface DashboardStats {
  totalBiens: number;
  tauxOccupation: number;
  revenusMois: number;
  impayesEnCours: number;
  locatairesActifs?: number;
  // Pour locataire
  loyerMensuel?: number;
  prochainPaiement?: string;
  nomLogement?: string;
}

interface UserContextType {
  user: UserProfile | null;
  stats: DashboardStats | null;
  loading: boolean;
  error: string | null;
  refreshUser: () => Promise<void>;
  refreshStats: () => Promise<void>;
}

const UserContext = createContext<UserContextType | undefined>(undefined);

// Provider
interface UserProviderProps {
  children: ReactNode;
}

export const UserProvider: React.FC<UserProviderProps> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchUser = async () => {
    try {
      const token = getToken();
      if (!token) {
        setLoading(false);
        return;
      }

      const profile = await getProfile();
      const userData = profile.user as UserProfile;
      setUser(userData);

      // Applique la langue enregistrée côté serveur (prime sur le détecteur).
      if (userData.preferences?.language) {
        i18n.changeLanguage(userData.preferences.language);
      }

      // Set explicit theme
      if (userData.preferences?.theme) {
        const themePref = userData.preferences.theme;
        localStorage.setItem('theme', themePref);
        if (themePref === 'dark') {
          document.documentElement.setAttribute('data-theme', 'dark');
          document.documentElement.classList.add('dark');
        } else {
          document.documentElement.setAttribute('data-theme', 'hopegestion');
          document.documentElement.classList.remove('dark');
        }
      }
    } catch (err) {
      console.error('Erreur lors de la récupération du profil:', err);
      setError('Impossible de récupérer le profil utilisateur');
    }
  };

  const fetchStats = async () => {
    if (!user) return;
    try {
      const data = await apiCall<{ stats: DashboardStats }>(`${BASE_URL}/dashboard/stats/${user.userType}`);
      setStats(data.stats);
    } catch (err) {
      console.error('Erreur lors de la récupération des stats:', err);
    }
  };

  const refreshUser = async () => {
    setLoading(true);
    await fetchUser();
    setLoading(false);
  };

  const refreshStats = async () => {
    await fetchStats();
  };

  useEffect(() => {
    const init = async () => {
      await fetchUser();
      setLoading(false);
    };
    init();
  }, []);

  // Les statistiques ne sont plus chargées d'office à chaque ouverture (T-128) : seuls les accueils
  // propriétaire et locataire les affichent, et ils les demandent eux-mêmes (refreshStats).
  // Avant, chaque page (Biens, Locataires…) déclenchait /dashboard/stats pour rien, et l'accueil
  // gestionnaire rechargeait ses KPI une seconde fois à l'arrivée de ces statistiques.

  return (
    <UserContext.Provider value={{ user, stats, loading, error, refreshUser, refreshStats }}>
      {children}
    </UserContext.Provider>
  );
};

// Hook
export const useUser = (): UserContextType => {
  const context = useContext(UserContext);
  if (context === undefined) {
    throw new Error('useUser must be used within a UserProvider');
  }
  return context;
};

export default UserContext;
