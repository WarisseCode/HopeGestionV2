// frontend/src/main.tsx
// En premier : corrige l'espace des milliers avant tout formatage (voir utils/numberSpacing.ts)
import './utils/numberSpacing';
// Avant le premier rendu : remplace les photos envoyées introuvables (fichiers perdus) par un
// visuel neutre au lieu de l'icône d'image cassée (voir utils/brokenImageFallback.ts)
import './utils/brokenImageFallback';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import App from './App.tsx';
import { queryClient } from './api/queryClient';
import ErrorBoundary from './components/ErrorBoundary';
import './i18n'; // Initialise le moteur i18n avant le rendu de l'app
import './index.css';
import { prefetchDashboardRoute } from './utils/routePrefetch';
import { installerSessionFetch } from './utils/sessionFetch';

// Avant tout appel au serveur : une session expirée est renouvelée partout (voir utils/sessionFetch.ts)
installerSessionFetch();

// Avant le premier rendu : lance le téléchargement du code de la mise en page et de la page
// demandée, en parallèle des vérifications et du profil (voir utils/routePrefetch.ts)
prefetchDashboardRoute(window.location.pathname);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary showDetails={import.meta.env.DEV}>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);