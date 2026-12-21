// Séparation du panel admin sur un sous-domaine dédié (ex. https://admin.hopegestion.com).
//
// INTERRUPTEUR : variable de build VITE_ADMIN_URL (adresse complète du panel).
//  - Absente → comportement historique : le panel est sur /admin du site, rien ne change.
//  - Définie → le panel et la page d'invitation de l'équipe n'existent QUE sur ce sous-domaine ;
//              sur le site public, /admin donne la page « introuvable ».
// POURQUOI un interrupteur : on peut déployer ce code avant que le DNS / le certificat / nginx
// soient prêts sans se verrouiller dehors, puis activer d'un seul geste.
// Le serveur applique la même règle (ADMIN_HOST) : ce fichier ne sert qu'à l'affichage.

let origin = '';
let host = '';
try {
  const raw = import.meta.env.VITE_ADMIN_URL as string | undefined;
  if (raw) {
    const u = new URL(raw);
    origin = u.origin;
    host = u.host.toLowerCase();
  }
} catch {
  // Adresse mal formée : on reste en mode historique plutôt que de casser le site.
}

/** Adresse complète du panel (https://admin.…), '' si la séparation n'est pas activée. */
export const ADMIN_URL = origin;
export const adminSeparated = host !== '';
/** On est sur le sous-domaine du panel. */
export const isAdminHost = adminSeparated && window.location.host.toLowerCase() === host;
/** Le panel (et l'invitation d'équipe) existent sur ce domaine. */
export const showAdminArea = !adminSeparated || isAdminHost;

// Le sous-domaine admin ne doit pas apparaître dans les moteurs de recherche.
if (isAdminHost) {
  const meta = document.createElement('meta');
  meta.name = 'robots';
  meta.content = 'noindex, nofollow';
  document.head.appendChild(meta);
}
