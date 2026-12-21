// backend/utils/adminHost.ts
// Séparation du panel admin sur un sous-domaine dédié (ex. admin.hopegestion.com).
//
// INTERRUPTEUR : variable d'environnement ADMIN_HOST (nom d'hôte seul, sans https://).
//  - Absente  → comportement historique inchangé (panel accessible sur /admin du site public).
//  - Définie  → l'API du panel et la connexion de l'équipe ne répondent QUE sur ce sous-domaine.
// POURQUOI un interrupteur : on peut déployer ce code avant que le DNS, le certificat et nginx
// soient prêts, sans se verrouiller dehors ; on l'active ensuite d'un seul geste.
//
// IMPORTANT : on lit l'en-tête Host tel que nginx le transmet (proxy_set_header Host $host),
// PAS req.hostname : avec `trust proxy`, Express préfère X-Forwarded-Host, qu'un visiteur peut
// forger. L'en-tête Host, lui, choisit déjà le bloc nginx servi.
// Ce n'est pas une authentification (le mot de passe reste le vrai verrou) : cela rend le panel
// introuvable sur le site public.
import { Request, Response, NextFunction } from 'express';

export const STAFF_ROLES = ['admin', 'direction'];

/** Nom d'hôte du panel admin (minuscules), ou '' si la séparation n'est pas activée. */
export const adminHostName = (): string => (process.env.ADMIN_HOST || '').trim().toLowerCase();

export const isAdminSeparated = (): boolean => adminHostName() !== '';

/** Hôte demandé par le navigateur, sans port, en minuscules. */
export function requestHost(req: Pick<Request, 'headers'>): string {
    const raw = String(req.headers?.host || '').toLowerCase();
    return raw.replace(/:\d+$/, '');
}

export const isAdminHostRequest = (req: Pick<Request, 'headers'>): boolean =>
    isAdminSeparated() && requestHost(req) === adminHostName();

/** Adresse publique du panel (https://admin.…), ou null si la séparation n'est pas activée. */
export const adminPublicUrl = (): string | null =>
    isAdminSeparated() ? `https://${adminHostName()}` : null;

/**
 * Sur le site public, le panel doit être introuvable : même réponse 404 qu'une adresse
 * inexistante (aucun indice qu'il existe).
 */
export const adminHostOnly = (req: Request, res: Response, next: NextFunction) => {
    if (!isAdminSeparated() || isAdminHostRequest(req)) return next();
    return res.status(404).json({
        error: 'Route not found',
        message: 'The requested resource does not exist',
    });
};

/**
 * Connexion : l'équipe (admin / direction) se connecte uniquement sur le sous-domaine admin,
 * et ce sous-domaine n'accepte QUE l'équipe. Ainsi aucune session d'équipe n'existe sur le site
 * public (cookie et jeton propres à chaque domaine) et inversement.
 * Renvoie un message de refus, ou null si la connexion est permise.
 */
export function hostLoginRefusal(req: Pick<Request, 'headers'>, role: string | undefined): string | null {
    if (!isAdminSeparated()) return null;
    const staff = !!role && STAFF_ROLES.includes(role);
    const onAdminHost = isAdminHostRequest(req);
    if (staff && !onAdminHost) {
        return `Les comptes de l'équipe se connectent sur ${adminPublicUrl()}.`;
    }
    if (!staff && onAdminHost) {
        return "Cet espace est réservé à l'équipe HopeGestion.";
    }
    return null;
}
