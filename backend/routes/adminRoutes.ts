// backend/routes/adminRoutes.ts
import { Router, Response, NextFunction } from 'express';
import { body, param } from 'express-validator';
import { AuthenticatedRequest } from '../middleware/authMiddleware';
import pool from '../db/database'; // Fix circular dependency
import { validate } from '../middleware/validate';
import { invalidateMaintenanceCache, ensureEmergencyToken } from '../middleware/maintenanceMiddleware';
import { logAdminAction } from '../utils/adminAudit';
import { invalidatePlatformSettings, getAgentSettings, AGENT_BORNES } from '../utils/platformSettings';
import { configModele, modeleConfigure } from '../services/agent/gateway';
import { validatePassword } from '../utils/passwordUtils';
import { adminPublicUrl } from '../utils/adminHost';
import { authService } from '../services/AuthService';

const router = Router();

const adminIdParam = param('id').isInt({ min: 1 }).withMessage('Identifiant invalide');
const userActionRules = [
    adminIdParam,
    body('action').notEmpty().withMessage('Action requise').bail().isString().isLength({ max: 50 }).withMessage('Action invalide'),
    body('value').optional({ nullable: true }).isString().isLength({ max: 100 }).withMessage('Valeur invalide'),
    body('confirmEmail').optional({ nullable: true }).isString().isLength({ max: 255 }).withMessage('Confirmation invalide'),
];
const assignSubRules = [
    body('userId').notEmpty().withMessage('userId est obligatoire').bail().isInt({ min: 1 }).withMessage('userId invalide'),
    body('planId').notEmpty().withMessage('planId est obligatoire').bail().isInt({ min: 1 }).withMessage('planId invalide'),
];
// Rôles de l'équipe : jamais concernés par les abonnements (aucune limite ne leur est appliquée).
const STAFF_ACCOUNT_ROLES = ['admin', 'direction'];
const settingsRules = [body('settings').isObject().withMessage('settings doit être un objet')];
const inviteRules = [
    body('email').notEmpty().withMessage('Email requis').bail().isEmail().withMessage('Email valide requis'),
    body('expiresInHours').optional({ nullable: true }).isInt({ min: 1, max: 720 }).withMessage('Durée invalide (heures)'),
    body('role').optional({ nullable: true }).isIn(['admin', 'direction']).withMessage('Rôle invalide'),
];

// ── Contrôle d'accès du panel ─────────────────────────────────────────────
// Deux niveaux :
//  - verifyStaff (tout le routeur) : 'admin' OU 'direction'. Le rôle « direction » (ex. un CTO
//    non technique) consulte tout et peut attribuer/annuler un abonnement.
//  - adminOnly (routes sensibles) : réservé au rôle 'admin' — actions sur les comptes,
//    configuration, invitations, maintenance.
// POURQUOI côté serveur : masquer un bouton dans l'interface ne protège rien ; c'est cette
// vérification qui fait foi. Tout rôle inconnu reste refusé (liste blanche).
const STAFF_ROLES = ['admin', 'direction'];

const verifyStaff = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (req.userRole && STAFF_ROLES.includes(req.userRole)) {
        next();
    } else {
        return res.status(403).json({ message: 'Accès refusé. Réservé à l\'équipe de la plateforme.' });
    }
};

const adminOnly = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (req.userRole === 'admin') return next();
    // Une tentative de la direction sur une zone réservée est tracée (pas de silence).
    await logAdminAction(req, {
        action: 'ADMIN_ACCESS_DENIED', entityType: 'route',
        details: { method: req.method, path: req.originalUrl.split('?')[0] },
    });
    return res.status(403).json({ message: 'Cette action est réservée aux administrateurs.' });
};

// ── Journal : ce que la direction ne voit pas ─────────────────────────────
// Les actions faites par un compte administrateur sont réservées aux administrateurs.
// POURQUOI filtrer côté SQL (et pas dans l'interface) : sinon les lignes circulent quand
// même dans la réponse de l'API. On exclut sur user_id ET sur user_name : d'anciennes
// lignes (maintenance) n'ont pas d'user_id mais portent l'email de l'admin.
// Le filtre s'applique à TOUS les endroits qui lisent audit_logs (historique, fil d'activité
// de l'accueil, activité récente d'une fiche) — pas seulement à la page Historique.
const hideAdminActorsSql = (alias = ''): string => {
    const c = alias ? `${alias}.` : '';
    return `(COALESCE(${c}user_id, '') NOT IN (SELECT id::text FROM users WHERE role = 'admin')
             AND COALESCE(${c}user_name, '') NOT IN (SELECT email FROM users WHERE role = 'admin' AND email IS NOT NULL))`;
};
const isDirection = (req: AuthenticatedRequest) => req.userRole === 'direction';

// ── Journal : QUI a fait l'action ─────────────────────────────────────────
// POURQUOI : AuditService écrit 'System/Unknown' quand l'appelant ne fournit pas de nom, ce qui
// est le cas des connexions (la majorité des lignes). L'auteur est pourtant connu par user_id ;
// à défaut (compte supprimé depuis), l'email est souvent dans details. NULL = vraiment inconnu.
//
// La conversion se fait sur user_id (texte), PAS sur users.id : `users.id::text = ...` empêche
// d'utiliser la clé primaire et relit toute la table des comptes à chaque ligne. Le CASE évite
// une erreur de conversion sur un ancien user_id non numérique.
const auditActorSql = (alias: string): string => `COALESCE(
    NULLIF(${alias}.user_name, 'System/Unknown'),
    (SELECT au.email FROM users au
      WHERE au.id = CASE WHEN ${alias}.user_id ~ '^[0-9]{1,9}$' THEN ${alias}.user_id::int END),
    ${alias}.details->>'email')`;

// Même recherche d'auteur, écrite pour un FILTRE : les comptes correspondants sont trouvés une
// seule fois, au lieu d'une sous-requête par ligne du journal. L'email du détail ne compte que si
// l'auteur est introuvable, comme ci-dessus : sinon on trouverait des lignes par leur cible.
const auditActorMatchSql = (param: string): string => `(
    NULLIF(user_name, 'System/Unknown') ILIKE ${param}
    OR (NULLIF(user_name, 'System/Unknown') IS NULL AND (
        user_id IN (SELECT id::text FROM users WHERE email ILIKE ${param})
        OR (details->>'email' ILIKE ${param} AND NOT EXISTS (
            SELECT 1 FROM users au
             WHERE au.id = CASE WHEN user_id ~ '^[0-9]{1,9}$' THEN user_id::int END)))))`;

// ── Journal : raccourcis « À surveiller » ─────────────────────────────────
// Listes fermées, définies ici : le client n'envoie qu'un nom de groupe, et les compteurs
// portent forcément sur les mêmes actions que la liste affichée.
const WATCH_GROUPS: Record<string, string[]> = {
    failed_logins: ['FAILED_LOGIN'],
    denied: ['ADMIN_ACCESS_DENIED', 'ADMIN_ACTION_BLOCKED'],
    deletions: ['ADMIN_USER_DELETED', 'DELETE_USER', 'permanent_delete'],
    maintenance: ['MAINTENANCE_ENABLED', 'MAINTENANCE_DISABLED', 'MAINTENANCE_SCHEDULED',
        'MAINTENANCE_SCHEDULE_CANCELLED', 'MAINTENANCE_UPDATED', 'MAINTENANCE_EMERGENCY_DISABLED'],
};

// Apply verifyStaff to all routes defined below
router.use(verifyStaff);

// ==============================================
// 1. DASHBOARD STATS
// ==============================================
router.get('/stats', async (req: AuthenticatedRequest, res: Response) => {
    try {
        // All counts in parallel for speed
        const [usersRes, activeRes, agenciesRes, propertiesRes, lotsRes, tenantsRes] = await Promise.all([
            pool.query('SELECT COUNT(*) FROM users'),
            pool.query("SELECT COUNT(*) FROM users WHERE statut = 'actif'"),
            pool.query('SELECT COUNT(*) FROM owners'),
            // Sans les éléments en corbeille (suppression réversible : la ligne reste en base).
            pool.query('SELECT COUNT(*) FROM buildings WHERE deleted_at IS NULL'),
            pool.query('SELECT COUNT(*) FROM lots WHERE deleted_at IS NULL'),
            pool.query('SELECT COUNT(*) FROM tenants WHERE deleted_at IS NULL'),
        ]);

        // Revenue — safe query with fallback
        let revenue = 0;
        let paymentsCount = 0;
        try {
            const revRes = await pool.query("SELECT COALESCE(SUM(montant),0) as total, COUNT(*) as cnt FROM payments");
            revenue = parseFloat(revRes.rows[0].total) || 0;
            paymentsCount = parseInt(revRes.rows[0].cnt) || 0;
        } catch (e) {
            // payments table might not exist yet
        }

        // Users created this month vs last month for trend
        let usersThisMonth = 0;
        let usersLastMonth = 0;
        try {
            const trendRes = await pool.query(`
                SELECT 
                    COUNT(*) FILTER (WHERE created_at >= DATE_TRUNC('month', CURRENT_DATE)) as this_month,
                    COUNT(*) FILTER (WHERE created_at >= DATE_TRUNC('month', CURRENT_DATE - INTERVAL '1 month') 
                                     AND created_at < DATE_TRUNC('month', CURRENT_DATE)) as last_month
                FROM users
            `);
            usersThisMonth = parseInt(trendRes.rows[0].this_month) || 0;
            usersLastMonth = parseInt(trendRes.rows[0].last_month) || 0;
        } catch (e) {}

        const usersTrend = usersLastMonth > 0 
            ? Math.round(((usersThisMonth - usersLastMonth) / usersLastMonth) * 100) 
            : usersThisMonth > 0 ? 100 : 0;

        res.json({
            users: {
                total: parseInt(usersRes.rows[0].count),
                active: parseInt(activeRes.rows[0].count),
                thisMonth: usersThisMonth,
                trend: usersTrend
            },
            revenue: {
                total: revenue,
                currency: 'FCFA',
                paymentsCount
            },
            agencies: parseInt(agenciesRes.rows[0].count),
            properties: parseInt(propertiesRes.rows[0].count),
            lots: parseInt(lotsRes.rows[0].count),
            tenants: parseInt(tenantsRes.rows[0].count),
        });

    } catch (error: any) {
        console.error('Error fetching admin stats:', error);
        res.status(500).json({ message: 'Erreur lors de la récupération des statistiques.' });
    }
});

// ==============================================
// 1b. GROWTH DATA (monthly users + payments)
// ==============================================
router.get('/stats/growth', async (req: AuthenticatedRequest, res: Response) => {
    try {
        // Users created per month (last 12 months)
        const usersGrowth = await pool.query(`
            SELECT 
                TO_CHAR(DATE_TRUNC('month', created_at), 'Mon') as month,
                EXTRACT(MONTH FROM DATE_TRUNC('month', created_at)) as month_num,
                COUNT(*) as users
            FROM users
            WHERE created_at >= CURRENT_DATE - INTERVAL '12 months'
            GROUP BY DATE_TRUNC('month', created_at)
            ORDER BY DATE_TRUNC('month', created_at)
        `);

        // Payments per month (last 12 months)
        let paymentsGrowth: any[] = [];
        try {
            const payRes = await pool.query(`
                SELECT 
                    TO_CHAR(DATE_TRUNC('month', date_paiement), 'Mon') as month,
                    COALESCE(SUM(montant), 0) as revenue
                FROM payments
                WHERE date_paiement >= CURRENT_DATE - INTERVAL '12 months'
                GROUP BY DATE_TRUNC('month', date_paiement)
                ORDER BY DATE_TRUNC('month', date_paiement)
            `);
            paymentsGrowth = payRes.rows;
        } catch (e) {}

        // Merge into unified array
        const months = usersGrowth.rows.map(row => {
            const pay = paymentsGrowth.find(p => p.month === row.month);
            return {
                name: row.month,
                users: parseInt(row.users),
                revenue: pay ? parseFloat(pay.revenue) : 0
            };
        });

        res.json({ growth: months });

    } catch (error: any) {
        console.error('Error fetching growth:', error);
        res.json({ growth: [] });
    }
});

// ==============================================
// 1c. RECENT ACTIVITY (from audit_logs)
// ==============================================
router.get('/stats/activity', async (req: AuthenticatedRequest, res: Response) => {
    try {
        const result = await pool.query(`
            SELECT 
                al.id,
                al.action,
                al.module,
                al.entity_type,
                al.details,
                ${auditActorSql('al')} AS actor,
                al.created_at,
                al.ip_address
            FROM audit_logs al
            ${isDirection(req) ? `WHERE ${hideAdminActorsSql('al')}` : ''}
            ORDER BY al.created_at DESC
            LIMIT 15
        `);

        const activity = result.rows.map(row => ({
            id: row.id,
            user: row.actor || 'Système',
            action: formatAction(row.action, row.module),
            time: formatTimeAgo(new Date(row.created_at)),
            // Valeurs brutes : l'interface les traduit avec la même table que la page Activité.
            rawAction: row.action,
            createdAt: row.created_at,
            type: getActivityType(row.action),
            details: row.details,
            ip: row.ip_address
        }));

        res.json({ activity });

    } catch (error: any) {
        console.error('Error fetching activity:', error);
        res.json({ activity: [] });
    }
});

// Helper: Format action into readable text
function formatAction(action: string, module?: string): string {
    const actions: Record<string, string> = {
        'LOGIN_SUCCESS': 'Connexion réussie',
        'LOGIN_FAILED': 'Tentative de connexion échouée',
        'PASSWORD_RESET_REQUESTED': 'Demande de réinitialisation MDP',
        'PASSWORD_RESET_COMPLETED': 'Mot de passe réinitialisé',
        'USER_CREATED': 'Nouveau compte créé',
        'USER_UPDATED': 'Profil mis à jour',
        'BUILDING_CREATED': 'Nouvel immeuble ajouté',
        'TENANT_CREATED': 'Nouveau locataire ajouté',
        'PAYMENT_CREATED': 'Paiement enregistré',
        'PAYMENT_VALIDATED': 'Paiement validé',
    };
    return actions[action] || action.replace(/_/g, ' ').toLowerCase();
}

// Helper: Format relative time
function formatTimeAgo(date: Date): string {
    const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
    if (seconds < 60) return 'À l\'instant';
    if (seconds < 3600) return `Il y a ${Math.floor(seconds / 60)} min`;
    if (seconds < 86400) return `Il y a ${Math.floor(seconds / 3600)}h`;
    if (seconds < 604800) return `Il y a ${Math.floor(seconds / 86400)}j`;
    return date.toLocaleDateString('fr-FR');
}

// Helper: Determine activity type for UI styling
function getActivityType(action: string): string {
    if (action.includes('FAIL') || action.includes('ERROR') || action.includes('DELETE')) return 'error';
    if (action.includes('WARNING') || action.includes('SUSPEND')) return 'warning';
    if (action.includes('SUCCESS') || action.includes('CREATED') || action.includes('VALIDATED')) return 'success';
    return 'info';
}


// ==============================================
// 2. USERS MANAGEMENT
// ==============================================
router.get('/users', async (req: AuthenticatedRequest, res: Response) => {
    try {
        const { search, role, status, verified, provider } = req.query;
        
        // Filtre séparé du SELECT : il sert à la liste et au nombre de résultats.
        let query = 'WHERE 1=1';
        const params: any[] = [];
        let paramIndex = 1;

        // La direction ne voit pas les comptes administrateurs (cohérent avec l'historique, T-132) :
        // pas utile à un rôle non technique, et inutile d'exposer l'existence de ces comptes.
        // Le total des statistiques (ci-dessous) reste global.
        if (isDirection(req)) {
            query += ` AND role <> 'admin'`;
        }

        if (search) {
            query += ` AND (nom ILIKE $${paramIndex} OR email ILIKE $${paramIndex} OR telephone ILIKE $${paramIndex})`;
            params.push(`%${search}%`);
            paramIndex++;
        }

        if (role && role !== 'all') {
            query += ` AND role = $${paramIndex}`;
            params.push(role);
            paramIndex++;
        }

        if (status && status !== 'all') {
             query += ` AND statut = $${paramIndex}`;
             params.push(status);
             paramIndex++;
        }

        if (verified === 'true') {
            query += ` AND is_verified = true`;
        } else if (verified === 'false') {
            query += ` AND (is_verified = false OR is_verified IS NULL)`;
        }

        if (provider && provider !== 'all') {
            query += ` AND auth_provider = $${paramIndex}`;
            params.push(provider);
            paramIndex++;
        }

        const result = await pool.query(`
            SELECT id, nom, email, telephone, role, user_type, statut, created_at,
                   is_verified, auth_provider, google_id, avatar_url, is_guest
            FROM users ${query} ORDER BY created_at DESC LIMIT 200`, params);
        // Nombre réel de résultats : la page doit pouvoir dire que la liste est coupée à 200.
        const matchRes = await pool.query(`SELECT COUNT(*) FROM users ${query}`, params);


        // Get total count for stats
        const countRes = await pool.query('SELECT COUNT(*) FROM users');
        
        res.json({ 
            users: result.rows,
            matching: parseInt(matchRes.rows[0].count),
            total: parseInt(countRes.rows[0].count)
        });

    } catch (error: any) {
        console.error('Error fetching admin users:', error);
        res.status(500).json({ message: 'Erreur lors de la récupération des utilisateurs.' });
    }
});

// GET user details
router.get('/users/:id', async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    try {
        const userRes = await pool.query(`
            SELECT id, nom, email, telephone, role, user_type, statut, created_at,
                   is_verified, auth_provider, google_id, avatar_url, is_guest, preferences
            FROM users WHERE id = $1
        `, [id]);

        if (userRes.rows.length === 0) {
            return res.status(404).json({ message: 'Utilisateur introuvable.' });
        }

        const user = userRes.rows[0];

        // La direction ne consulte pas la fiche d'un administrateur (même réponse qu'un compte inexistant).
        if (isDirection(req) && user.role === 'admin') {
            return res.status(404).json({ message: 'Utilisateur introuvable.' });
        }

        // Get related data
        let ownerData = null;
        try {
            const ownerRes = await pool.query(`
                SELECT ou.role as owner_role, ou.is_active, o.name as agency_name, o.manager_code
                FROM owner_user ou
                JOIN owners o ON ou.owner_id = o.id
                WHERE ou.user_id = $1
            `, [id]);
            if (ownerRes.rows.length > 0) ownerData = ownerRes.rows;
        } catch (e) {}

        // Recent activity
        let recentActivity: any[] = [];
        // La direction ne voit pas l'activité d'un compte administrateur.
        const hideActivity = isDirection(req) && user.role === 'admin';
        try {
            if (hideActivity) throw new Error('hidden');
            const actRes = await pool.query(`
                SELECT action, module, created_at 
                FROM audit_logs WHERE user_id = $1 
                ORDER BY created_at DESC LIMIT 10
            `, [id!.toString()]);
            recentActivity = actRes.rows;
        } catch (e) {}

        res.json({ user, ownerData, recentActivity });

    } catch (error: any) {
        console.error('Error fetching user details:', error);
        res.status(500).json({ message: 'Erreur lors de la récupération des détails.' });
    }
});

// Admin Actions on Users
//
// POURQUOI ces garde-fous côté serveur : l'interface cache déjà certains boutons, mais un
// appel direct à l'API (ou un onglet périmé) les contournerait. Sans eux, un admin pouvait
// se supprimer / se rétrograder lui-même, ou retirer le DERNIER admin actif et verrouiller
// toute la plateforme. Chaque action est tracée (avant/après, IP) — refus compris.
const ADMIN_ACTION_AUDIT: Record<string, string> = {
    promote: 'ADMIN_USER_PROMOTED',
    suspend: 'ADMIN_USER_SUSPENDED',
    reactivate: 'ADMIN_USER_REACTIVATED',
    delete: 'ADMIN_USER_DELETED',
    verify: 'ADMIN_USER_VERIFIED',
    unverify: 'ADMIN_USER_UNVERIFIED',
    change_role: 'ADMIN_ROLE_CHANGED',
    reset_password: 'ADMIN_PASSWORD_RESET_SENT',
};

router.post('/users/:id/action', adminOnly, validate(userActionRules), async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    const { action, value, confirmEmail } = req.body;

    try {
        if (!Object.prototype.hasOwnProperty.call(ADMIN_ACTION_AUDIT, action)) {
            return res.status(400).json({ message: 'Action non reconnue.' });
        }

        // État AVANT : sert à la fois aux garde-fous et au journal.
        const targetRes = await pool.query(
            'SELECT id, nom, email, role, statut, is_verified FROM users WHERE id = $1', [id]);
        if (targetRes.rows.length === 0) {
            return res.status(404).json({ message: 'Utilisateur introuvable.' });
        }
        const target = targetRes.rows[0];
        const snapshot = { nom: target.nom, email: target.email, role: target.role, statut: target.statut, is_verified: target.is_verified };
        const isSelf = Number(id) === Number(req.userId);

        // Refus tracé : on garde la preuve d'une tentative bloquée.
        const refuse = async (status: number, message: string, reason: string) => {
            await logAdminAction(req, {
                action: 'ADMIN_ACTION_BLOCKED', entityType: 'user', entityId: id,
                before: snapshot, details: { attempted: action, value: value ?? null, reason },
            });
            return res.status(status).json({ message });
        };

        // 1. Pas d'action destructrice sur soi-même.
        const selfForbidden = ['suspend', 'delete'];
        if (isSelf && (selfForbidden.includes(action) || (action === 'change_role' && value !== 'admin'))) {
            return refuse(403, 'Vous ne pouvez pas effectuer cette action sur votre propre compte.', 'self_action');
        }

        // 2. Ne jamais retirer le dernier administrateur actif.
        const removesAdmin = target.role === 'admin' && (
            action === 'suspend' || action === 'delete' || (action === 'change_role' && value !== 'admin'));
        if (removesAdmin) {
            const others = await pool.query(
                "SELECT COUNT(*)::int AS n FROM users WHERE role = 'admin' AND statut = 'actif' AND id <> $1", [id]);
            if (others.rows[0].n === 0) {
                return refuse(409, 'Action impossible : c\'est le dernier administrateur actif de la plateforme.', 'last_admin');
            }
        }

        // 3. Suppression définitive : jamais sur un admin (le rétrograder d'abord, deux étapes
        //    volontaires) et seulement si l'email exact est retapé (confirmation côté serveur).
        if (action === 'delete') {
            if (target.role === 'admin') {
                return refuse(400, 'Rétrogradez d\'abord ce compte (changer le rôle) avant de le supprimer.', 'delete_admin');
            }
            if (String(confirmEmail || '').trim().toLowerCase() !== String(target.email || '').toLowerCase()) {
                return refuse(400, 'Confirmation invalide : retapez l\'email exact du compte à supprimer.', 'bad_confirmation');
            }
        }

        let message = '';
        let after: Record<string, any> | null = null;

        if (action === 'promote') {
            await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [id]);
            after = { ...snapshot, role: 'admin' };
            message = 'Utilisateur promu Admin avec succès.';
        } else if (action === 'suspend') {
            await pool.query("UPDATE users SET statut = 'inactif' WHERE id = $1", [id]);
            after = { ...snapshot, statut: 'inactif' };
            message = 'Compte utilisateur suspendu.';
        } else if (action === 'reactivate') {
            await pool.query("UPDATE users SET statut = 'actif' WHERE id = $1", [id]);
            after = { ...snapshot, statut: 'actif' };
            message = 'Compte utilisateur réactivé.';
        } else if (action === 'delete') {
            // Journal AVANT la suppression : la ligne disparaît, la trace doit rester.
            await logAdminAction(req, { action: 'ADMIN_USER_DELETED', entityType: 'user', entityId: id, before: snapshot, after: null });
            await pool.query('DELETE FROM users WHERE id = $1', [id]);
            return res.json({ message: 'Utilisateur supprimé définitivement.' });
        } else if (action === 'verify') {
            await pool.query('UPDATE users SET is_verified = true WHERE id = $1', [id]);
            after = { ...snapshot, is_verified: true };
            message = 'Compte vérifié manuellement.';
        } else if (action === 'unverify') {
            await pool.query('UPDATE users SET is_verified = false WHERE id = $1', [id]);
            after = { ...snapshot, is_verified: false };
            message = 'Vérification du compte révoquée.';
        } else if (action === 'change_role') {
            if (!value) return res.status(400).json({ message: 'Nouveau rôle requis.' });
            const allowedRoles = ['admin', 'gestionnaire', 'manager', 'comptable', 'viewer', 'agent_recouvreur'];
            if (!allowedRoles.includes(value)) {
                return res.status(400).json({ message: `Rôle invalide. Valeurs acceptées: ${allowedRoles.join(', ')}` });
            }
            await pool.query('UPDATE users SET role = $1 WHERE id = $2', [value, id]);
            after = { ...snapshot, role: value };
            message = `Rôle changé en "${value}".`;
        } else if (action === 'reset_password') {
            // Était un faux (message « email envoyé » sans rien envoyer). On réutilise le vrai
            // flux « mot de passe oublié » : jeton à usage unique de 15 min envoyé à l'utilisateur
            // lui-même — l'admin ne voit ni ne choisit jamais le mot de passe.
            await authService.forgotPassword(target.email, req.ip || 'unknown', (req.headers['user-agent'] as string) || 'unknown');
            message = 'Un email de réinitialisation a été envoyé à l\'utilisateur.';
        }

        await logAdminAction(req, {
            action: ADMIN_ACTION_AUDIT[action] as string, entityType: 'user', entityId: id,
            before: snapshot, after, details: { target: target.email },
        });
        res.json({ message });
    } catch (error: any) {
        console.error(`Error performing action ${action} on user ${id}:`, error);
        res.status(500).json({ message: 'Erreur lors de l\'exécution de l\'action.' });
    }
});

// ==============================================
// 3. AGENCIES (OWNERS/GESTIONNAIRES)
// ==============================================
router.get('/agencies', async (req: AuthenticatedRequest, res: Response) => {
    try {
        const query = `
            SELECT
                o.id,
                o.name as agency_name,
                o.manager_code,
                o.created_at as joined_date,
                m.names as manager_name,
                m.email,
                m.phone,
                m.avatar_url,
                m.any_active,
                COALESCE(bc.n, 0) as property_count,
                COALESCE(lc.n, 0) as lot_count,
                COALESCE(tc.n, 0) as client_count,
                COALESCE(pc.total, 0) as total_revenue
            FROM owners o
            -- UNE ligne par agence, même avec plusieurs gestionnaires : une jointure directe
            -- répétait l'agence et comptait ses revenus plusieurs fois dans le total.
            LEFT JOIN LATERAL (
                SELECT STRING_AGG(u.nom, ', ' ORDER BY ou.id) AS names,
                       (ARRAY_AGG(u.email ORDER BY ou.id))[1] AS email,
                       (ARRAY_AGG(u.telephone ORDER BY ou.id))[1] AS phone,
                       (ARRAY_AGG(u.avatar_url ORDER BY ou.id))[1] AS avatar_url,
                       BOOL_OR(LOWER(u.statut) = 'actif') AS any_active -- NULL si aucun gestionnaire
                FROM owner_user ou
                JOIN users u ON u.id = ou.user_id
                WHERE ou.owner_id = o.id AND ou.role = 'gestionnaire' AND ou.is_active IS NOT FALSE
            ) m ON TRUE
            -- Totaux calculés UNE fois pour toutes les agences, puis rattachés : quatre
            -- sous-requêtes par agence prenaient près d'une seconde à 2 000 agences.
            LEFT JOIN (SELECT owner_id, COUNT(*) AS n FROM buildings
                        WHERE deleted_at IS NULL GROUP BY owner_id) bc ON bc.owner_id = o.id
            LEFT JOIN (SELECT b.owner_id, COUNT(*) AS n FROM lots l JOIN buildings b ON l.building_id = b.id
                        WHERE b.deleted_at IS NULL AND l.deleted_at IS NULL GROUP BY b.owner_id) lc ON lc.owner_id = o.id
            LEFT JOIN (SELECT owner_id, COUNT(*) AS n FROM tenants
                        WHERE deleted_at IS NULL GROUP BY owner_id) tc ON tc.owner_id = o.id
            LEFT JOIN (SELECT owner_id, SUM(montant) AS total FROM payments GROUP BY owner_id) pc ON pc.owner_id = o.id
            ORDER BY o.created_at DESC
        `;

        const result = await pool.query(query);

        const agencies = result.rows.map(row => {
            return {
                id: row.id,
                name: row.agency_name || row.manager_name || 'Agence sans nom',
                managerName: row.manager_name || 'Non assigné',
                email: row.email || '',
                phone: row.phone || '',
                managerCode: row.manager_code,
                propertyCount: parseInt(row.property_count || '0'),
                lotCount: parseInt(row.lot_count || '0'),
                clientCount: parseInt(row.client_count || '0'),
                totalRevenue: parseFloat(row.total_revenue || '0'),
                // Statut du gestionnaire. Sans gestionnaire : 'unassigned', et non « inactif ».
                status: row.any_active === null ? 'unassigned' : row.any_active ? 'active' : 'inactive',
                joinedDate: row.joined_date,
                avatarUrl: row.avatar_url
            };
        });

        res.json({ agencies });

    } catch (error: any) {
        console.error('Error fetching agencies:', error);
        res.status(500).json({ message: 'Erreur lors de la récupération des agences.' });
    }
});


// ==============================================
// 4. FINANCES (Global)
// ==============================================
router.get('/finances', async (req: AuthenticatedRequest, res: Response) => {
    try {
        // Deux notions DISTINCTES (elles étaient confondues avant) :
        //  - revenue  = l'argent de la plateforme : paiements d'abonnement APPROUVÉS (subscription_payments) ;
        //  - volume   = les loyers encaissés par les gestionnaires via la plateforme (payments).
        // Avant, « revenus » = 5 % du volume des loyers (valeur inventée) et la requête lisait une colonne
        // inexistante (p.status au lieu de p.statut) : l'erreur était avalée et la page restait vide.
        const [revMonthly, volMonthly, revTotal, volTotal, txRes] = await Promise.all([
            pool.query(`
                SELECT TO_CHAR(COALESCE(payment_date, created_at), 'YYYY-MM') AS ym, SUM(amount) AS total
                FROM subscription_payments
                WHERE status = 'approved' AND COALESCE(payment_date, created_at) >= date_trunc('month', CURRENT_DATE) - INTERVAL '11 months'
                GROUP BY 1`),
            pool.query(`
                SELECT TO_CHAR(date_paiement, 'YYYY-MM') AS ym, SUM(montant) AS total
                FROM payments
                WHERE date_paiement >= date_trunc('month', CURRENT_DATE) - INTERVAL '11 months'
                GROUP BY 1`),
            pool.query(`SELECT COALESCE(SUM(amount), 0) AS total FROM subscription_payments WHERE status = 'approved'`),
            pool.query(`SELECT COALESCE(SUM(montant), 0) AS total FROM payments`),
            pool.query(`
                SELECT sp.id, sp.amount, COALESCE(sp.payment_date, sp.created_at) AS paid_at, sp.status,
                       u.nom AS user_name, pl.display_name AS plan_name
                FROM subscription_payments sp
                LEFT JOIN users u ON u.id = sp.user_id
                LEFT JOIN plans pl ON pl.id = sp.plan_id
                ORDER BY COALESCE(sp.payment_date, sp.created_at) DESC
                LIMIT 20`),
        ]);

        // 12 derniers mois, y compris ceux sans paiement (courbe sans trou)
        const rev = new Map<string, number>(revMonthly.rows.map((r: any) => [r.ym, parseFloat(r.total)]));
        const vol = new Map<string, number>(volMonthly.rows.map((r: any) => [r.ym, parseFloat(r.total)]));
        const history: Array<{ name: string; revenue: number; volume: number }> = [];
        const now = new Date();
        for (let k = 11; k >= 0; k--) {
            const d = new Date(now.getFullYear(), now.getMonth() - k, 1);
            const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            history.push({
                name: d.toLocaleDateString('fr-FR', { month: 'short' }),
                revenue: rev.get(ym) || 0,
                volume: vol.get(ym) || 0,
            });
        }

        const statusOf = (s: string | null) =>
            s === 'approved' ? 'success' : (s === 'failed' || s === 'declined' || s === 'canceled' || s === 'cancelled') ? 'failed' : 'pending';

        res.json({
            revenue: {
                total: parseFloat(revTotal.rows[0].total) || 0,
                volume: parseFloat(volTotal.rows[0].total) || 0,
            },
            history,
            transactions: txRes.rows.map((r: any) => ({
                id: r.id,
                type: r.plan_name ? `Abonnement ${r.plan_name}` : 'Abonnement',
                user: r.user_name || 'Utilisateur inconnu',
                amount: parseFloat(r.amount) || 0,
                date: new Date(r.paid_at).toLocaleDateString('fr-FR'),
                status: statusOf(r.status),
            })),
        });
    } catch (error: any) {
        // On ne renvoie plus un faux « tout est à zéro » : une panne doit se voir.
        console.error('Error fetching admin finances:', error);
        res.status(500).json({ message: 'Erreur lors de la récupération des finances.' });
    }
});

// ==============================================
// 5. SUBSCRIPTIONS MANAGEMENT
// ==============================================
router.get('/subscriptions', async (req: AuthenticatedRequest, res: Response) => {
    try {
        // Retourne les plans en aliasant les colonnes pour correspondre au frontend AdminSubscriptions.tsx
        const plansRes = await pool.query(`
            SELECT
                p.id,
                CASE p.name
                    WHEN 'free'       THEN 'Gratuit'
                    WHEN 'pro'        THEN 'Pro'
                    WHEN 'enterprise' THEN 'Enterprise'
                    ELSE p.display_name
                END AS name,
                '' AS description,
                p.price,
                'FCFA' AS currency,
                COALESCE(p.duration_months, 1) * 30 AS duration_days,
                p.max_properties,
                p.max_tenants AS max_lots,
                -1 AS max_users,
                p.features,
                p.is_active
            FROM plans p
            WHERE p.is_active = true
            ORDER BY p.price ASC
        `);

        // Abonnements actifs avec infos utilisateur et plan
        const subsRes = await pool.query(`
            SELECT
                s.id, s.user_id, s.plan_id, s.status,
                s.start_date AS starts_at,
                s.end_date   AS expires_at,
                u.nom   AS user_name,
                u.email AS user_email,
                CASE p.name
                    WHEN 'free'       THEN 'Gratuit'
                    WHEN 'pro'        THEN 'Pro'
                    WHEN 'enterprise' THEN 'Enterprise'
                    ELSE p.display_name
                END AS plan_name,
                p.price AS plan_price
            FROM subscriptions s
            JOIN users u ON u.id = s.user_id
            JOIN plans  p ON p.id = s.plan_id
            ORDER BY s.created_at DESC
        `);

        // Nombre d'abonnés actifs par plan
        const countPerPlan = await pool.query(`
            SELECT plan_id, COUNT(*) AS count
            FROM subscriptions
            WHERE status = 'active' AND (end_date IS NULL OR end_date > NOW())
            GROUP BY plan_id
        `);

        res.json({
            plans: plansRes.rows,
            subscriptions: subsRes.rows,
            stats: countPerPlan.rows
        });

    } catch (error: any) {
        console.error('Error fetching subscriptions:', error);
        res.status(500).json({ message: 'Erreur lors de la récupération des abonnements.' });
    }
});

// Synthèse des abonnements : de vrais indicateurs de suivi pour l'admin ET la direction (lecture seule).
//
// POURQUOI ces définitions (la base n'a ni facture ni échéance de paiement, donc pas de « impayé »
// au sens comptable) :
//  - payants actifs      : abonnement `active`, plan payant (price > 0), non expiré ;
//  - expirent sous 7/30 j : parmi eux, date de fin proche → à relancer avant coupure ;
//  - expirés à renouveler : `active` mais date de fin dépassée sur un plan payant (la ligne n'est pas
//                           basculée automatiquement : c'est exactement ce qu'il faut repérer) ;
//  - en attente de paiement : l'abonné a lancé le paiement (`pending_payment`) sans le terminer, 30 derniers jours ;
//  - paiements échoués    : `subscription_payments.status = 'failed'`, 30 derniers jours.
// Les comptes de l'équipe sont exclus (ils n'ont pas d'abonnement).
router.get('/subscriptions/overview', async (req: AuthenticatedRequest, res: Response) => {
    try {
        const [counts, revenue, failed, followUp] = await Promise.all([
            pool.query(`
                SELECT
                    COUNT(*) FILTER (WHERE s.status = 'active' AND p.price > 0
                                       AND (s.end_date IS NULL OR s.end_date > NOW()))                         AS paying_active,
                    COUNT(*) FILTER (WHERE s.status = 'active' AND p.price > 0
                                       AND s.end_date > NOW() AND s.end_date <= NOW() + INTERVAL '7 days')     AS expiring_7,
                    COUNT(*) FILTER (WHERE s.status = 'active' AND p.price > 0
                                       AND s.end_date > NOW() AND s.end_date <= NOW() + INTERVAL '30 days')    AS expiring_30,
                    COUNT(*) FILTER (WHERE s.status = 'active' AND p.price > 0
                                       AND s.end_date IS NOT NULL AND s.end_date <= NOW())                     AS expired,
                    COUNT(*) FILTER (WHERE s.status = 'pending_payment'
                                       AND s.created_at >= NOW() - INTERVAL '30 days')                         AS pending_payment
                FROM subscriptions s
                JOIN plans p ON p.id = s.plan_id
                JOIN users u ON u.id = s.user_id
                WHERE u.role NOT IN ('admin', 'direction')`),
            pool.query(`
                SELECT
                    COALESCE(SUM(amount) FILTER (WHERE COALESCE(payment_date, created_at) >= date_trunc('month', CURRENT_DATE)), 0) AS this_month,
                    COALESCE(SUM(amount) FILTER (WHERE COALESCE(payment_date, created_at) >= date_trunc('month', CURRENT_DATE) - INTERVAL '1 month'
                                                   AND COALESCE(payment_date, created_at) <  date_trunc('month', CURRENT_DATE)), 0) AS last_month
                FROM subscription_payments
                WHERE status = 'approved'`),
            pool.query(`
                SELECT COUNT(*) AS n FROM subscription_payments
                WHERE status = 'failed' AND COALESCE(payment_date, created_at) >= NOW() - INTERVAL '30 days'`),
            // À suivre : expirés d'abord, puis les plus proches de la fin ; 15 lignes suffisent pour agir.
            pool.query(`
                SELECT s.id, s.end_date AS expires_at, u.nom AS user_name, u.email AS user_email,
                       CASE p.name WHEN 'pro' THEN 'Pro' WHEN 'enterprise' THEN 'Enterprise' ELSE p.display_name END AS plan_name,
                       (s.end_date <= NOW()) AS is_expired
                FROM subscriptions s
                JOIN plans p ON p.id = s.plan_id
                JOIN users u ON u.id = s.user_id
                WHERE s.status = 'active' AND p.price > 0 AND s.end_date IS NOT NULL
                  AND s.end_date <= NOW() + INTERVAL '30 days'
                  AND u.role NOT IN ('admin', 'direction')
                ORDER BY s.end_date ASC
                LIMIT 15`),
        ]);

        const c = counts.rows[0] || {};
        const n = (v: any) => parseInt(v, 10) || 0;
        res.json({
            payingActive: n(c.paying_active),
            expiring7: n(c.expiring_7),
            expiring30: n(c.expiring_30),
            expired: n(c.expired),
            pendingPayment: n(c.pending_payment),
            failedPayments30d: n(failed.rows[0]?.n),
            revenueThisMonth: parseFloat(revenue.rows[0]?.this_month) || 0,
            revenueLastMonth: parseFloat(revenue.rows[0]?.last_month) || 0,
            followUp: followUp.rows.map((r: any) => ({
                id: r.id,
                userName: r.user_name,
                userEmail: r.user_email,
                planName: r.plan_name,
                expiresAt: r.expires_at,
                expired: !!r.is_expired,
            })),
        });
    } catch (error: any) {
        // Pas de faux « tout à zéro » : une panne doit se voir.
        console.error('Error fetching subscriptions overview:', error);
        res.status(500).json({ message: "Erreur lors de la récupération de la synthèse des abonnements." });
    }
});

// Assign a plan to a user
router.post('/subscriptions/assign', validate(assignSubRules), async (req: AuthenticatedRequest, res: Response) => {
    const { userId, planId } = req.body;

    try {
        if (!userId || !planId) {
            return res.status(400).json({ message: 'userId et planId requis.' });
        }

        const planRes = await pool.query('SELECT * FROM plans WHERE id = $1', [planId]);
        if (planRes.rows.length === 0) {
            return res.status(404).json({ message: 'Plan introuvable.' });
        }
        const plan = planRes.rows[0];

        // Pour le plan Free, end_date = NULL (pas d'expiration)
        const durationMonths: number = plan.duration_months || 1;
        const endDate: Date | null = plan.price === 0 ? null : new Date(Date.now() + durationMonths * 30 * 24 * 60 * 60 * 1000);

        const targetUser = await pool.query('SELECT id, nom, email, role, current_plan_id FROM users WHERE id = $1', [userId]);
        if (targetUser.rows.length === 0) {
            return res.status(404).json({ message: 'Utilisateur introuvable.' });
        }
        // Un compte de l'équipe (admin, direction) n'a pas d'abonnement : il n'est soumis à aucune limite.
        if (STAFF_ACCOUNT_ROLES.includes(targetUser.rows[0].role)) {
            return res.status(400).json({ message: "Un compte de l'équipe n'a pas besoin d'abonnement." });
        }
        const prevSub = await pool.query(
            `SELECT id, plan_id, status, end_date FROM subscriptions
             WHERE user_id = $1 AND status IN ('active','pending_payment') ORDER BY created_at DESC LIMIT 1`, [userId]);

        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            // Annuler tout abonnement actif ou en attente existant
            await client.query(
                `UPDATE subscriptions
                 SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW()
                 WHERE user_id = $1 AND status IN ('active', 'pending_payment')`,
                [userId]
            );

            // Créer le nouvel abonnement actif
            await client.query(
                `INSERT INTO subscriptions (user_id, plan_id, status, start_date, end_date)
                 VALUES ($1, $2, 'active', NOW(), $3)`,
                [userId, planId, endDate]
            );

            // Mettre à jour le plan courant sur l'utilisateur
            await client.query(
                'UPDATE users SET current_plan_id = $1 WHERE id = $2',
                [planId, userId]
            );

            await client.query('COMMIT');
        } catch (err) {
            await client.query('ROLLBACK');
            throw err;
        } finally {
            client.release();
        }

        await logAdminAction(req, {
            action: 'ADMIN_SUBSCRIPTION_ASSIGNED', entityType: 'subscription', entityId: userId,
            before: prevSub.rows[0] ? { plan_id: prevSub.rows[0].plan_id, status: prevSub.rows[0].status, end_date: prevSub.rows[0].end_date } : null,
            after: { plan_id: planId, plan: plan.display_name, status: 'active', end_date: endDate },
            details: { target: targetUser.rows[0].email },
        });

        const expireLabel = endDate ? `Expire le ${endDate.toLocaleDateString('fr-FR')}.` : 'Sans expiration.';
        res.json({ message: `Plan "${plan.display_name}" attribué avec succès. ${expireLabel}` });

    } catch (error: any) {
        console.error('Error assigning subscription:', error);
        res.status(500).json({ message: 'Erreur lors de l\'attribution du plan.' });
    }
});

// Cancel a subscription
router.post('/subscriptions/:id/cancel', validate([adminIdParam]), async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    try {
        const before = await pool.query('SELECT id, user_id, plan_id, status, end_date FROM subscriptions WHERE id = $1', [id]);
        if (before.rows.length === 0) {
            return res.status(404).json({ message: 'Abonnement introuvable.' });
        }
        const owner = await pool.query('SELECT role FROM users WHERE id = $1', [before.rows[0].user_id]);
        if (owner.rows[0] && STAFF_ACCOUNT_ROLES.includes(owner.rows[0].role)) {
            return res.status(400).json({ message: "Un compte de l'équipe n'a pas d'abonnement à annuler." });
        }
        await pool.query(
            `UPDATE subscriptions
             SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW()
             WHERE id = $1`,
            [id]
        );
        await logAdminAction(req, {
            action: 'ADMIN_SUBSCRIPTION_CANCELLED', entityType: 'subscription', entityId: id,
            before: before.rows[0], after: { ...before.rows[0], status: 'cancelled' },
        });
        res.json({ message: 'Abonnement annulé.' });
    } catch (error: any) {
        res.status(500).json({ message: 'Erreur lors de l\'annulation.' });
    }
});

// ==============================================
// 5b. ADMIN AUDIT LOGS (full list with filters)
// ==============================================
router.get('/audit-logs', async (req: AuthenticatedRequest, res: Response) => {
    try {
        const { search, action, module: mod, from, to, watch, export: isExport, page = '1', limit = '50' } = req.query;

        // Refus explicite plutôt que filtre ignoré : une liste complète présentée comme
        // « filtrée » induirait en erreur.
        const validDate = (v: unknown) => v === undefined || (typeof v === 'string' && !Number.isNaN(Date.parse(v)));
        if (!validDate(from) || !validDate(to)) {
            return res.status(400).json({ message: 'Période invalide.' });
        }
        if (watch !== undefined && !(typeof watch === 'string' && Object.prototype.hasOwnProperty.call(WATCH_GROUPS, watch))) {
            return res.status(400).json({ message: 'Raccourci inconnu.' });
        }
        const offset = (parseInt(page as string) - 1) * parseInt(limit as string);

        // WHERE construit à part pour servir à la fois à la liste et au comptage
        // (l'ancien comptage réécrivait le texte de la requête avec une regex fragile).
        let where = 'WHERE 1=1';
        const params: any[] = [];
        let paramIndex = 1;

        if (isDirection(req)) {
            where += ` AND ${hideAdminActorsSql()}`;
        }
        // Période [from, to[ : instants ISO calculés par le navigateur, donc « aujourd'hui »
        // commence à minuit chez la personne qui consulte, pas à minuit UTC.
        if (from) {
            where += ` AND created_at >= $${paramIndex}`;
            params.push(new Date(from as string).toISOString());
            paramIndex++;
        }
        if (to) {
            where += ` AND created_at < $${paramIndex}`;
            params.push(new Date(to as string).toISOString());
            paramIndex++;
        }
        // Copie faite ICI : les compteurs dépendent de la période et du rôle, pas des filtres suivants.
        const scopeWhere = where;
        const scopeParams = [...params];

        if (watch) {
            where += ` AND action = ANY($${paramIndex})`;
            params.push(WATCH_GROUPS[watch as string]);
            paramIndex++;
        }
        if (search) {
            // Même expression que l'auteur affiché : ce qu'on voit à l'écran doit être trouvable.
            where += ` AND (${auditActorMatchSql(`$${paramIndex}`)} OR action ILIKE $${paramIndex} OR ip_address ILIKE $${paramIndex})`;
            params.push(`%${search}%`);
            paramIndex++;
        }
        if (action && action !== 'all') {
            where += ` AND action = $${paramIndex}`;
            params.push(action);
            paramIndex++;
        }
        if (mod && mod !== 'all') {
            where += ` AND module = $${paramIndex}`;
            params.push(mod);
            paramIndex++;
        }

        // Get total count
        const countRes = await pool.query(`SELECT COUNT(*) FROM audit_logs ${where}`, [...params]);
        const total = parseInt(countRes.rows[0].count);

        // Get paginated results
        const query = `
            SELECT id, user_id, action, module, entity_type, entity_id,
                   details, ${auditActorSql('audit_logs')} AS user_name, ip_address, user_agent, created_at
            FROM audit_logs ${where}
            ORDER BY created_at DESC LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
        params.push(parseInt(limit as string), offset);

        const result = await pool.query(query, params);

        // Get distinct actions and modules for filter dropdowns
        let actions: string[] = [];
        let modules: string[] = [];
        try {
            // Les listes de filtres ne doivent pas non plus révéler les types d'actions des admins.
            const hide = isDirection(req) ? `AND ${hideAdminActorsSql()}` : '';
            const actionsRes = await pool.query(`SELECT DISTINCT action FROM audit_logs WHERE 1=1 ${hide} ORDER BY action`);
            const modulesRes = await pool.query(`SELECT DISTINCT module FROM audit_logs WHERE module IS NOT NULL ${hide} ORDER BY module`);
            actions = actionsRes.rows.map(r => r.action);
            modules = modulesRes.rows.map(r => r.module);
        } catch (e) {}

        // Compteurs des raccourcis. En cas d'échec : null (« inconnu »), surtout pas 0.
        let watchCounts: Record<string, number> | null = null;
        try {
            const n = scopeParams.length;
            const groups = Object.keys(WATCH_GROUPS);
            const cols = groups.map((g, i) => `COUNT(*) FILTER (WHERE action = ANY($${n + i + 1}))::int AS ${g}`);
            const countsRes = await pool.query(
                `SELECT ${cols.join(', ')} FROM audit_logs ${scopeWhere}`,
                [...scopeParams, ...groups.map(g => WATCH_GROUPS[g])]);
            watchCounts = countsRes.rows[0];
        } catch (e) {
            console.error('Error counting watched activity:', e);
        }

        // Un export fait sortir des emails et des adresses IP : on garde la trace de qui l'a fait.
        if (isExport === '1') {
            await logAdminAction(req, {
                action: 'ADMIN_AUDIT_EXPORTED', entityType: 'audit_logs',
                details: { rows: result.rows.length, search, watch, from, to, activity: action, section: mod },
            });
        }

        res.json({
            watchCounts,
            logs: result.rows,
            total,
            page: parseInt(page as string),
            totalPages: Math.ceil(total / parseInt(limit as string)),
            filters: { actions, modules }
        });

    } catch (error: any) {
        console.error('Error fetching audit logs:', error);
        // Un journal de sécurité en panne ne doit pas ressembler à un journal vide.
        res.status(500).json({ message: "Erreur lors de la lecture du journal d'activité." });
    }
});

// ── Connexions échouées à répétition (24 dernières heures) ─────────────────
// Deux angles : un COMPTE visé (mot de passe deviné), une ADRESSE IP qui insiste (plusieurs
// emails essayés). Seuil plus haut pour l'IP : un opérateur mobile ou un bureau partage
// souvent une même adresse entre plusieurs personnes.
const LOGIN_ALERT_ACCOUNT = 5;
const LOGIN_ALERT_IP = 10;

router.get('/audit-logs/login-alerts', async (req: AuthenticatedRequest, res: Response) => {
    try {
        const hide = isDirection(req) ? `AND ${hideAdminActorsSql()}` : '';
        const result = await pool.query(`
            WITH failed AS (
                SELECT LOWER(details->>'email') AS email, ip_address, created_at
                FROM audit_logs
                WHERE action = 'FAILED_LOGIN' AND created_at >= NOW() - INTERVAL '24 hours' ${hide}
            ), alerts AS (
                SELECT 'account' AS kind, email AS value, COUNT(*)::int AS attempts,
                       COUNT(DISTINCT ip_address)::int AS others, MAX(created_at) AS last_at
                FROM failed WHERE email IS NOT NULL GROUP BY email HAVING COUNT(*) >= $1
                UNION ALL
                SELECT 'ip', ip_address, COUNT(*)::int, COUNT(DISTINCT email)::int, MAX(created_at)
                FROM failed WHERE ip_address IS NOT NULL GROUP BY ip_address HAVING COUNT(*) >= $2
            )
            SELECT * FROM alerts ORDER BY attempts DESC, last_at DESC LIMIT 10
        `, [LOGIN_ALERT_ACCOUNT, LOGIN_ALERT_IP]);
        res.json({ alerts: result.rows });
    } catch (error: any) {
        console.error('Error computing login alerts:', error);
        res.status(500).json({ message: 'Erreur lors du contrôle des connexions.' });
    }
});

// ==============================================
// 5c. ADMIN SETTINGS
// ==============================================
router.get('/settings', adminOnly, async (req: AuthenticatedRequest, res: Response) => {
    try {
        // Check if settings table exists
        const settings: any = {};
        try {
            const result = await pool.query('SELECT key, value FROM admin_settings');
            result.rows.forEach(row => { settings[row.key] = row.value; });
        } catch (e: any) {
            // Table pas encore créée (42P01) : les valeurs par défaut sont les vraies. Toute autre
            // erreur remonte : afficher « inscriptions ouvertes » sans le savoir serait trompeur.
            if (e?.code !== '42P01') throw e;
        }

        // Return settings with defaults
        res.json({
            platform: {
                allowRegistration: settings['allow_registration'] !== 'false',
                requireEmailVerification: settings['require_email_verification'] !== 'false',
            },
            email: {
                host: process.env.EMAIL_HOST || '',
                port: process.env.EMAIL_PORT || '',
                user: process.env.EMAIL_USER ? '***configuré***' : 'Non configuré',
                from: process.env.EMAIL_FROM || '',
            },
            system: {
                nodeVersion: process.version,
                environment: process.env.NODE_ENV || 'development',
                databaseConnected: true,
                frontendUrl: process.env.FRONTEND_URL || 'Non configuré',
            }
        });

    } catch (error: any) {
        console.error('Error fetching settings:', error);
        res.status(500).json({ message: 'Erreur lors de la récupération des paramètres.' });
    }
});

router.put('/settings', adminOnly, validate(settingsRules), async (req: AuthenticatedRequest, res: Response) => {
    try {
        const rawSettings = req.body.settings;
        if (!rawSettings || typeof rawSettings !== 'object') {
            return res.status(400).json({ message: 'Paramètres invalides.' });
        }
        // Liste blanche : on n'écrit que les réglages que le code lit réellement. Les anciennes
        // clés (nom et description de la plateforme, nombre max de biens, rôle par défaut) étaient enregistrées sans effet ; la limite
        // de biens dépend maintenant uniquement du plan d'abonnement. Les clés inconnues sont
        // ignorées sans erreur (un ancien onglet encore ouvert peut les renvoyer).
        const BOOLEAN_SETTINGS = ['allow_registration', 'require_email_verification', 'agent_ia_actif'];
        const ALLOWED_SETTINGS = [...BOOLEAN_SETTINGS, ...Object.keys(AGENT_BORNES)];
        const settings: Record<string, any> = {};
        for (const k of ALLOWED_SETTINGS) {
            if (rawSettings[k] === undefined) continue;
            if (BOOLEAN_SETTINGS.includes(k) && !['true', 'false'].includes(String(rawSettings[k]))) {
                return res.status(400).json({ message: `Valeur invalide pour ${k}.` });
            }
            const bornes = AGENT_BORNES[k as keyof typeof AGENT_BORNES];
            if (bornes) {
                const n = Number(rawSettings[k]);
                if (!Number.isInteger(n) || n < bornes.min || n > bornes.max) {
                    return res.status(400).json({ message: `Indiquez un nombre entier entre ${bornes.min} et ${bornes.max}.` });
                }
            }
            settings[k] = rawSettings[k];
        }
        if (Object.keys(settings).length === 0) {
            return res.status(400).json({ message: 'Aucun paramètre à enregistrer.' });
        }

        // Ensure admin_settings table exists
        await pool.query(`
            CREATE TABLE IF NOT EXISTS admin_settings (
                key VARCHAR(255) PRIMARY KEY,
                value TEXT,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);

        // Valeurs actuelles des clés touchées, pour le journal avant/après.
        const keys = Object.keys(settings);
        const prev = await pool.query('SELECT key, value FROM admin_settings WHERE key = ANY($1)', [keys]);
        const before: Record<string, any> = {};
        prev.rows.forEach((r: any) => { before[r.key] = r.value; });

        // Upsert each setting
        for (const [key, value] of Object.entries(settings)) {
            await pool.query(`
                INSERT INTO admin_settings (key, value, updated_at) 
                VALUES ($1, $2, NOW())
                ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = NOW()
            `, [key, String(value)]);
        }

        const after: Record<string, any> = {};
        for (const [k, v] of Object.entries(settings)) after[k] = String(v);
        await logAdminAction(req, { action: 'ADMIN_SETTINGS_UPDATED', entityType: 'settings', before, after });

        invalidatePlatformSettings(); // s'applique tout de suite, sans attendre le cache
        res.json({ message: 'Paramètres sauvegardés avec succès.' });

    } catch (error: any) {
        console.error('Error saving settings:', error);
        res.status(500).json({ message: 'Erreur lors de la sauvegarde.' });
    }
});

// GET /api/admin/agent — réglages et mesures de l'assistant IA (30 derniers jours).
// Aucune question ni réponse n'est renvoyée : l'admin suit l'usage, pas le contenu.
router.get('/agent', adminOnly, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const [reglages, mesures, mois] = await Promise.all([
            getAgentSettings(),
            pool.query(`
                SELECT COUNT(*)::int AS reponses, COUNT(DISTINCT user_id)::int AS gestionnaires,
                       COUNT(*) FILTER (WHERE statut = 'refusee')::int AS refusees,
                       COUNT(*) FILTER (WHERE statut = 'erreur')::int AS erreurs,
                       COUNT(*) FILTER (WHERE avis = 1)::int AS utiles,
                       COUNT(*) FILTER (WHERE avis = -1)::int AS inutiles,
                       ROUND(AVG(duree_ms) FILTER (WHERE statut <> 'erreur') / 1000.0, 1)::float8 AS duree_s
                  FROM agent_messages WHERE role = 'assistant' AND created_at >= NOW() - INTERVAL '30 days'`),
            // Même calcul que le plafond de routes/agentRoutes.ts.
            pool.query(`
                SELECT COALESCE(SUM(jetons_entree + jetons_sortie), 0)::float8 AS jetons FROM agent_messages
                 WHERE created_at >= date_trunc('month', NOW() AT TIME ZONE 'Africa/Porto-Novo') AT TIME ZONE 'Africa/Porto-Novo'`),
        ]);
        const { modele, url } = configModele();
        res.json({
            ...reglages, cleConfiguree: modeleConfigure(), modele, fournisseur: new URL(url).hostname,
            jetonsUtilises: mois.rows[0].jetons, mesures: mesures.rows[0],
        });
    } catch (error) {
        console.error('Error fetching agent stats:', error);
        res.status(500).json({ message: "Erreur lors du chargement de l'assistant IA." });
    }
});

// ==============================================
// 6. ADMIN INVITATION SYSTEM
// ==============================================
import crypto from 'crypto';
import bcrypt from 'bcrypt';

// Generate a secure invite code
function generateInviteCode(): string {
    return crypto.randomBytes(32).toString('hex');
}

// POST /api/admin/invite - Create invitation for new admin
router.post('/invite', adminOnly, validate(inviteRules), async (req: AuthenticatedRequest, res: Response) => {
    const { email, expiresInHours = 48, role: inviteRole = 'admin' } = req.body;

    if (!email || !email.includes('@')) {
        return res.status(400).json({ message: 'Email valide requis.' });
    }

    try {
        // Check if email already exists as user
        const existingUser = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
        if (existingUser.rows.length > 0) {
            return res.status(400).json({ message: 'Cet email est déjà associé à un compte.' });
        }

        // Check if invitation already exists
        const existingInvite = await pool.query('SELECT id FROM admin_invitations WHERE email = $1 AND used_at IS NULL', [email]);
        if (existingInvite.rows.length > 0) {
            return res.status(400).json({ message: 'Une invitation existe déjà pour cet email.' });
        }

        const inviteCode = generateInviteCode();
        const expiresAt = new Date(Date.now() + expiresInHours * 60 * 60 * 1000);

        await pool.query(
            `INSERT INTO admin_invitations (email, invite_code, invited_by, expires_at, role)
             VALUES ($1, $2, $3, $4, $5)`,
            [email, inviteCode, req.userId, expiresAt, inviteRole]
        );

        // Le code d'invitation n'est JAMAIS journalisé (donne accès à un compte admin).
        await logAdminAction(req, {
            action: 'ADMIN_INVITE_CREATED', entityType: 'invitation', entityId: email,
            after: { email, role: inviteRole, expires_at: expiresAt.toISOString() },
        });

        // In production, send email with invite link
        // Avec le sous-domaine admin activé, la page d'invitation n'existe que là.
        const inviteLink = `${adminPublicUrl() || process.env.FRONTEND_URL || 'http://localhost:5174'}/invitation-equipe?code=${inviteCode}`;

        res.json({
            message: 'Invitation créée avec succès.',
            inviteLink,
            expiresAt: expiresAt.toISOString()
        });

    } catch (error: any) {
        console.error('Error creating admin invite:', error);
        res.status(500).json({ message: 'Erreur lors de la création de l\'invitation.' });
    }
});

// GET /api/admin/invites - List pending invitations
router.get('/invites', adminOnly, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const result = await pool.query(`
            SELECT ai.id, ai.email, ai.role, ai.expires_at, ai.created_at, ai.used_at,
                   u.nom as invited_by_name
            FROM admin_invitations ai
            LEFT JOIN users u ON ai.invited_by = u.id
            ORDER BY ai.created_at DESC
        `);
        res.json({ invitations: result.rows });
    } catch (error: any) {
        console.error('Error fetching invites:', error);
        res.status(500).json({ message: 'Erreur lors de la récupération des invitations.' });
    }
});

// DELETE /api/admin/invites/:id - Revoke invitation
router.delete('/invites/:id', adminOnly, validate([adminIdParam]), async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    try {
        const before = await pool.query('SELECT id, email, expires_at, used_at FROM admin_invitations WHERE id = $1', [id]);
        await pool.query('DELETE FROM admin_invitations WHERE id = $1', [id]);
        if (before.rows.length > 0) {
            await logAdminAction(req, { action: 'ADMIN_INVITE_REVOKED', entityType: 'invitation', entityId: id, before: before.rows[0] });
        }
        res.json({ message: 'Invitation révoquée.' });
    } catch (error: any) {
        res.status(500).json({ message: 'Erreur lors de la révocation.' });
    }
});

// ==============================================
// PUBLIC ROUTE: Accept invitation (No auth required)
// This needs to be added to index.ts as a public route
// ==============================================

export default router;

// Export invitation acceptance handler for use in separate public route
export async function acceptAdminInvite(req: any, res: Response) {
    const { code, email, password, nom } = req.body;

    if (!code || !email || !password) {
        return res.status(400).json({ message: 'Code, email et mot de passe requis.' });
    }

    try {
        // Validate invitation
        const inviteResult = await pool.query(
            `SELECT * FROM admin_invitations 
             WHERE invite_code = $1 AND email = $2 AND used_at IS NULL AND expires_at > NOW()`,
            [code, email]
        );

        if (inviteResult.rows.length === 0) {
            return res.status(400).json({ message: 'Invitation invalide, expirée ou déjà utilisée.' });
        }

        const invite = inviteResult.rows[0];
        // Rôle porté par l'invitation (liste blanche : jamais une valeur libre issue du client).
        const newRole: string = invite.role === 'direction' ? 'direction' : 'admin';

        // Même politique de mot de passe que l'inscription classique.
        const pwd = validatePassword(password);
        if (!pwd.isValid) {
            return res.status(400).json({ message: pwd.message ?? 'Mot de passe invalide.' });
        }

        // Hash password
        const hashedPassword = await bcrypt.hash(password, 10);

        // users.telephone est NOT NULL et UNIQUE : sans valeur, cette insertion échouait toujours
        // (l'invitation admin n'a donc jamais pu aboutir). Un compte d'équipe n'a pas de numéro
        // à saisir : on met un identifiant technique unique, modifiable plus tard dans « Mon compte ».
        // Le compte est « vérifié » d'office : le lien d'invitation a été envoyé à cet email.
        const placeholderPhone = `EQ-${crypto.randomBytes(6).toString('hex')}`;

        // Create admin user
        const userResult = await pool.query(
            `INSERT INTO users (email, password_hash, nom, role, user_type, statut, telephone, is_verified, created_at)
             VALUES ($1, $2, $3, $4, 'admin', 'actif', $5, true, NOW())
             RETURNING id, email, nom, role`,
            [email, hashedPassword, nom || (newRole === 'direction' ? 'Direction' : 'Admin'), newRole, placeholderPhone]
        );

        // Mark invitation as used
        await pool.query(
            'UPDATE admin_invitations SET used_at = NOW() WHERE id = $1',
            [invite.id]
        );

        // Route publique : pas de req authentifié, on trace l'acteur = le nouvel admin.
        await logAdminAction({ userId: userResult.rows[0].id, userRole: newRole, user: { email }, ip: req.ip, headers: req.headers } as any, {
            action: 'ADMIN_INVITE_ACCEPTED', entityType: 'user', entityId: userResult.rows[0].id,
            after: { email, role: newRole }, details: { invitedBy: invite.invited_by },
        });

        res.json({
            message: 'Compte Admin créé avec succès !',
            user: userResult.rows[0]
        });

    } catch (error: any) {
        console.error('Error accepting admin invite:', error);
        res.status(500).json({ message: 'Erreur lors de la création du compte.' });
    }
}

// ==============================================
// MAINTENANCE MODE
// ==============================================

// Règles de validation pour le mode maintenance
const maintenanceRules = [
    body('enabled').optional().isBoolean().withMessage('enabled doit être un booléen'),
    body('message').optional().isString().isLength({ max: 500 }).withMessage('Message trop long'),
    body('scheduledAt').optional({ nullable: true }).isISO8601().withMessage('scheduledAt doit être une date ISO 8601 valide'),
];

// GET /api/admin/maintenance/status - Récupérer le statut de maintenance
router.get('/maintenance/status', adminOnly, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const [modeResult, schedResult, msgResult] = await Promise.all([
            pool.query("SELECT value, description FROM system_settings WHERE key = 'maintenance_mode'"),
            pool.query("SELECT value FROM system_settings WHERE key = 'maintenance_scheduled_at'"),
            pool.query("SELECT value FROM system_settings WHERE key = 'maintenance_message'"),
        ]);

        const enabled = modeResult.rows.length > 0 && modeResult.rows[0].value === 'true';
        const scheduledAt = schedResult.rows.length > 0 ? schedResult.rows[0].value : null;
        const message = msgResult.rows.length > 0 && msgResult.rows[0].value
            ? msgResult.rows[0].value
            : 'Site en maintenance. Merci de votre patience.';

        res.json({ enabled, message, scheduledAt: scheduledAt ?? null });

    } catch (error: any) {
        console.error('Error fetching maintenance status:', error);
        res.status(500).json({ message: 'Erreur lors de la récupération du statut de maintenance.' });
    }
});

// PUT /api/admin/maintenance/toggle - Activer/désactiver ou programmer la maintenance
// Body: { enabled?: boolean, message?: string, scheduledAt?: string | null }
router.put('/maintenance/toggle', adminOnly, validate(maintenanceRules), async (req: AuthenticatedRequest, res: Response) => {
    try {
        const { enabled, message, scheduledAt } = req.body as {
            enabled?: boolean;
            message?: string;
            scheduledAt?: string | null;
        };

        // --- Cas 1 : activation/désactivation immédiate ---
        if (typeof enabled === 'boolean') {
            await pool.query(
                `UPDATE system_settings
                 SET value = $1, updated_at = NOW(), updated_by = $2
                 WHERE key = 'maintenance_mode'`,
                [enabled.toString(), req.userId]
            );
            // Si on active manuellement, effacer la programmation éventuelle
            if (enabled) {
                await pool.query(
                    `UPDATE system_settings SET value = NULL, updated_at = NOW()
                     WHERE key = 'maintenance_scheduled_at'`
                );
            }
        }

        // --- Cas 2 : programmation à une date future ---
        if (scheduledAt !== undefined) {
            // scheduledAt = null → annuler la programmation
            // scheduledAt = ISO string → programmer
            await pool.query(
                `INSERT INTO system_settings (key, value, value_type, description, updated_at, updated_by)
                 VALUES ('maintenance_scheduled_at', $1, 'timestamp', 'Date/heure d''activation programmée', NOW(), $2)
                 ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW(), updated_by = $2`,
                [scheduledAt ?? null, req.userId]
            );
            // Si on programme, s'assurer que maintenance_mode est false
            if (scheduledAt) {
                await pool.query(
                    `UPDATE system_settings SET value = 'false', updated_at = NOW()
                     WHERE key = 'maintenance_mode'`
                );
            }
        }

        // --- Message personnalisé ---
        if (message !== undefined) {
            await pool.query(
                `INSERT INTO system_settings (key, value, value_type, description, updated_at, updated_by)
                 VALUES ('maintenance_message', $1, 'string', 'Message personnalisé de maintenance', NOW(), $2)
                 ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW(), updated_by = $2`,
                [message, req.userId]
            );
        }

        // --- Audit log ---
        try {
            let action = 'MAINTENANCE_UPDATED';
            let details = 'Paramètres de maintenance mis à jour';
            if (typeof enabled === 'boolean') {
                action = enabled ? 'MAINTENANCE_ENABLED' : 'MAINTENANCE_DISABLED';
                details = `Mode maintenance ${enabled ? 'activé' : 'désactivé'} immédiatement`;
            } else if (scheduledAt) {
                action = 'MAINTENANCE_SCHEDULED';
                details = `Maintenance programmée pour ${scheduledAt}`;
            } else if (scheduledAt === null) {
                action = 'MAINTENANCE_SCHEDULE_CANCELLED';
                details = 'Programmation de maintenance annulée';
            }
            await logAdminAction(req, {
                action, entityType: 'maintenance_mode',
                after: { enabled: enabled ?? null, scheduledAt: scheduledAt ?? null, message: message ?? null },
                details: { description: details },
            });
        } catch (logError) {
            console.warn('Failed to log maintenance toggle:', logError);
        }

        invalidateMaintenanceCache();

        // Retourner l'état mis à jour
        const [modeRes, schedRes] = await Promise.all([
            pool.query("SELECT value FROM system_settings WHERE key = 'maintenance_mode'"),
            pool.query("SELECT value FROM system_settings WHERE key = 'maintenance_scheduled_at'"),
        ]);
        const newEnabled = modeRes.rows.length > 0 && modeRes.rows[0].value === 'true';
        const newScheduledAt = schedRes.rows.length > 0 ? schedRes.rows[0].value : null;

        res.json({
            message: 'Paramètres de maintenance mis à jour avec succès',
            enabled: newEnabled,
            scheduledAt: newScheduledAt ?? null,
        });

    } catch (error: any) {
        console.error('Error toggling maintenance mode:', error);
        res.status(500).json({ message: 'Erreur lors de la modification du mode maintenance.' });
    }
});

// DELETE /api/admin/maintenance/schedule - Annuler une maintenance programmée
router.delete('/maintenance/schedule', adminOnly, async (req: AuthenticatedRequest, res: Response) => {
    try {
        await pool.query(
            "UPDATE system_settings SET value = NULL, updated_at = NOW() WHERE key = 'maintenance_scheduled_at'"
        );
        invalidateMaintenanceCache();
        await logAdminAction(req, { action: 'MAINTENANCE_SCHEDULE_CANCELLED', entityType: 'maintenance_mode' });
        res.json({ message: 'Programmation de maintenance annulée.' });
    } catch (error: any) {
        console.error('Error cancelling maintenance schedule:', error);
        res.status(500).json({ message: 'Erreur lors de l\'annulation.' });
    }
});

// Export verification function for checking invite validity
export async function checkAdminInvite(req: any, res: Response) {
    const { code } = req.query;

    if (!code) {
        return res.status(400).json({ valid: false, message: 'Code requis.' });
    }

    try {
        const result = await pool.query(
            `SELECT email, role, expires_at FROM admin_invitations 
             WHERE invite_code = $1 AND used_at IS NULL AND expires_at > NOW()`,
            [code]
        );

        if (result.rows.length === 0) {
            return res.json({ valid: false, message: 'Invitation invalide ou expirée.' });
        }

        res.json({
            valid: true,
            email: result.rows[0].email,
            role: result.rows[0].role,
            expiresAt: result.rows[0].expires_at
        });

    } catch (error: any) {
        res.status(500).json({ valid: false, message: 'Erreur serveur.' });
    }
}

