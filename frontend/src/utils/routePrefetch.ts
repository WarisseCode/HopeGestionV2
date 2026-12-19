// frontend/src/utils/routePrefetch.ts
// Téléchargement anticipé du code de l'espace connecté à l'ouverture du site (T-128).
//
// Pourquoi : la mise en page (DashboardLayout…) et chaque page (Biens, Locataires…) sont
// chargées à la demande (React.lazy). Sans anticipation, le navigateur attend la réponse
// du profil, puis télécharge la mise en page, puis seulement la page : trois étapes en série,
// chacune coûtant un aller-retour réseau complet (lent depuis un mobile au Bénin).
// Ici, on lance ces téléchargements dès le démarrage, en parallèle des appels d'API.
//
// Sans risque : ce sont les mêmes `import()` que ceux de App.tsx et UserSpecificLayout.tsx.
// Le navigateur ne charge chaque module qu'une fois ; React.lazy retrouve donc le code déjà
// arrivé. Ce n'est qu'une avance : en cas d'échec, les erreurs sont ignorées ici, et le
// chargement normal (lazyWithReload) reprend la main avec sa propre gestion d'erreur.
// Aucune donnée n'est lue ni exposée : seul du code public est téléchargé.

type Importer = () => Promise<unknown>;

// Pages les plus ouvertes directement (rechargement, favori, lien). Les autres pages
// gardent le chargement à la demande habituel.
const DASHBOARD_PAGES: Record<string, Importer> = {
  biens: () => import('../pages/Biens'),
  locataires: () => import('../pages/Locataires'),
  proprietaires: () => import('../pages/Proprietaires'),
  locations: () => import('../pages/Locations'),
  contrats: () => import('../pages/Contrats'),
  finances: () => import('../pages/Finances'),
  quittances: () => import('../pages/Quittances'),
  gestionnaire: () => import('../pages/GestionnaireDashboard'),
  manager: () => import('../pages/GestionnaireDashboard'),
  proprietaire: () => import('../pages/ProprietaireDashboard'),
  locataire: () => import('../pages/LocataireDashboard'),
};

/** Rôle lu dans le jeton local, sans vérification : il ne sert qu'à choisir quel code télécharger. */
function readTokenKind(): { role?: string; userType?: string } | null {
  try {
    const token = localStorage.getItem('userToken');
    if (!token) return null;
    return JSON.parse(atob(token.split('.')[1]));
  } catch {
    return null;
  }
}

export function prefetchDashboardRoute(pathname: string): void {
  if (!pathname.startsWith('/dashboard')) return;
  const kind = readTokenKind();
  if (!kind) return; // pas connecté : la route renverra vers l'accueil, rien à anticiper

  const ignore = () => { /* le chargement normal gérera l'erreur */ };

  // Même choix de mise en page que UserSpecificLayout.tsx
  const isProprietaire = kind.userType === 'proprietaire' || kind.role === 'proprietaire';
  const isLocataire = kind.userType === 'locataire' || kind.role === 'locataire';
  const layout: Importer = isProprietaire
    ? () => import('../layout/ProprietaireLayout')
    : isLocataire
      ? () => import('../layout/LocataireLayout')
      : () => import('../layout/DashboardLayout');
  layout().catch(ignore);

  const segment = pathname.split('/')[2] ?? '';
  const page = DASHBOARD_PAGES[segment];
  if (page) page().catch(ignore);
}
