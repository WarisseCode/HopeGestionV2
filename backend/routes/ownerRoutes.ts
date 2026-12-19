// backend/routes/ownerRoutes.ts
import { Router, Response } from 'express';
// Photos reçues en base64 → fichiers avant enregistrement (T-129)
import { inlineImagesToFiles } from '../utils/inlineImages';
import { body, param } from 'express-validator';
import { protect, AuthenticatedRequest } from '../middleware/authMiddleware';
import { checkOwnerAccess } from '../middleware/ownerIsolation';
import { checkAgencyLimit } from '../middleware/subscriptionLimits';
import { validate } from '../middleware/validate';
import db from '../db/database';
import { cache, invalidateOwnerIdsCache } from '../utils/cache';

const router = Router();

const ownerIdParam = param('id').isInt({ min: 1 }).withMessage('Identifiant invalide');
const ownerCreateRules = [
    body('name').notEmpty().withMessage('Le nom est obligatoire').bail().isString().isLength({ max: 200 }).withMessage('Nom trop long'),
    body('phone').notEmpty().withMessage('Le téléphone est obligatoire').bail().isString().isLength({ max: 40 }).withMessage('Téléphone invalide'),
    body('email').optional({ nullable: true, checkFalsy: true }).isEmail().withMessage('Email invalide'),
    body('type').optional({ nullable: true }).isString().isLength({ max: 30 }).withMessage('Type invalide'),
    body('first_name').optional({ nullable: true }).isString().isLength({ max: 150 }).withMessage('Prénom invalide'),
];
const ownerUpdateRules = [
    ownerIdParam,
    body('name').optional({ nullable: true }).isString().isLength({ max: 200 }).withMessage('Nom trop long'),
    body('phone').optional({ nullable: true }).isString().isLength({ max: 40 }).withMessage('Téléphone invalide'),
    body('email').optional({ nullable: true, checkFalsy: true }).isEmail().withMessage('Email invalide'),
];
const ownerAssignUserRules = [
    ownerIdParam,
    body('user_id').notEmpty().withMessage('user_id est obligatoire').bail().isInt({ min: 1 }).withMessage('user_id invalide'),
    body('role').optional({ nullable: true }).isString().isLength({ max: 50 }).withMessage('Rôle invalide'),
    body('start_date').optional({ nullable: true, checkFalsy: true }).isISO8601().withMessage('Date invalide'),
    body('end_date').optional({ nullable: true, checkFalsy: true }).isISO8601().withMessage('Date invalide'),
];
const ownerRemoveUserRules = [
    ownerIdParam,
    param('userId').isInt({ min: 1 }).withMessage('Identifiant utilisateur invalide'),
];

// GET /api/owners - Liste des propriétaires
router.get('/', protect, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const userId = req.userId;
        const userRole = req.userRole;

        let query = '';
        let params: any[] = [];

        if (userRole === 'admin' || userRole === 'manager') {
            query = `
                SELECT o.*, 
                    (SELECT COUNT(*) FROM buildings WHERE owner_id = o.id) as total_properties,
                    (SELECT COUNT(*) FROM lots WHERE owner_id = o.id) as total_lots
                FROM owners o
                WHERE o.is_active = TRUE
                ORDER BY o.created_at DESC
            `;
        } else {
            query = `
                SELECT DISTINCT o.*, 
                    (SELECT COUNT(*) FROM buildings WHERE owner_id = o.id) as total_properties,
                    (SELECT COUNT(*) FROM lots WHERE owner_id = o.id) as total_lots
                FROM owners o
                INNER JOIN owner_user ou ON o.id = ou.owner_id
                WHERE ou.user_id = $1 AND ou.is_active = TRUE AND o.is_active = TRUE
                ORDER BY o.created_at DESC
            `;
            params = [userId];
        }

        const result = await db.query(query, params);
        res.json({ success: true, owners: result.rows });
    } catch (error) {
        console.error('Error fetching owners:', error);
        res.status(500).json({ success: false, message: 'Erreur serveur' });
    }
});

// GET /api/owners/:id - Détails d'un propriétaire
router.get('/:id', protect, checkOwnerAccess, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const ownerId = req.params.id;

        const ownersResult = await db.query(
            `SELECT * FROM owners WHERE id = $1 AND is_active = TRUE`,
            [ownerId]
        );

        if (ownersResult.rows.length === 0) {
            return res.status(404).json({ success: false, message: 'Propriétaire non trouvé' });
        }

        const usersResult = await db.query(
            `SELECT u.id, u.nom, u.email, u.role, ou.role as assignment_role,
                    ou.can_view_finances, ou.can_edit_properties, ou.can_manage_tenants,
                    ou.start_date, ou.end_date, ou.is_active
             FROM users u
             INNER JOIN owner_user ou ON u.id = ou.user_id
             WHERE ou.owner_id = $1`,
            [ownerId]
        );

        res.json({ 
            success: true, 
            owner: ownersResult.rows[0],
            users: usersResult.rows
        });
    } catch (error) {
        console.error('Error fetching owner details:', error);
        res.status(500).json({ success: false, message: 'Erreur serveur' });
    }
});

// POST /api/owners - Créer un nouveau propriétaire
router.post('/', protect, checkAgencyLimit, validate(ownerCreateRules), inlineImagesToFiles(['photo'], 'avatars'), async (req: AuthenticatedRequest, res: Response) => {
    try {
        const {
            type, name, first_name, phone, phone_secondary, email,
            address, city, country, id_number, photo, mobile_money_number, management_mode
        } = req.body;

        const existingResult = await db.query('SELECT id FROM owners WHERE phone = $1', [phone]);
        if (existingResult.rows.length > 0) {
            return res.status(400).json({ success: false, message: 'Ce numéro de téléphone est déjà utilisé' });
        }

        // Générer un code manager sécurisé (AG- + 6 alphanum aléatoires)
        const managerCode = `AG-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
        console.log(`[ownerRoutes] Creating owner with managerCode: ${managerCode}`);

        // [SÉCURITÉ] Propriétaire + lien owner_user dans une seule transaction : si le lien
        // échoue, le propriétaire n'est pas créé non plus (pas de propriétaire orphelin).
        const txClient = await db.connect();
        let ownerId: number;
        try {
            await txClient.query('BEGIN');

            const result = await txClient.query(
                `INSERT INTO owners (
                    type, name, first_name, phone, phone_secondary, email,
                    address, city, country, id_number, photo, mobile_money_number, management_mode,
                    manager_code
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
                [
                    type || 'individual', name, first_name, phone, phone_secondary, email,
                    address, city, country || 'Bénin', id_number, photo, mobile_money_number, management_mode || 'direct',
                    managerCode
                ]
            );

            ownerId = result.rows[0].id;
            const userId = req.userId;

            await txClient.query(
                `INSERT INTO owner_user (owner_id, user_id, role, start_date, is_active)
                 VALUES ($1, $2, 'owner', CURRENT_DATE, TRUE)`,
                [ownerId, userId]
            );

            await txClient.query('COMMIT');
            invalidateOwnerIdsCache(userId); // nouveau propriétaire visible tout de suite
        } catch (txError) {
            try { await txClient.query('ROLLBACK'); } catch (rbError) {
                console.error('Error rolling back owner creation:', rbError);
            }
            throw txError;
        } finally {
            txClient.release();
        }

        res.status(201).json({ success: true, message: 'Propriétaire créé avec succès', ownerId });
    } catch (error) {
        console.error('Error creating owner:', error);
        res.status(500).json({ success: false, message: 'Erreur serveur' });
    }
});

// PUT /api/owners/:id - Modifier un propriétaire
router.put('/:id', protect, validate(ownerUpdateRules), checkOwnerAccess, inlineImagesToFiles(['photo'], 'avatars'), async (req: AuthenticatedRequest, res: Response) => {
    try {
        const ownerId = req.params.id;
        const {
            type, name, first_name, phone, phone_secondary, email,
            address, city, country, id_number, photo, mobile_money_number, management_mode
        } = req.body;

        await db.query(
            `UPDATE owners SET
                type = $1, name = $2, first_name = $3, phone = $4, phone_secondary = $5,
                email = $6, address = $7, city = $8, country = $9, id_number = $10,
                photo = $11, mobile_money_number = $12, management_mode = $13, updated_at = CURRENT_TIMESTAMP
             WHERE id = $14`,
            [type, name, first_name, phone, phone_secondary, email, address, city, country, id_number, photo, mobile_money_number, management_mode, ownerId]
        );

        res.json({ success: true, message: 'Propriétaire modifié avec succès' });
    } catch (error) {
        console.error('Error updating owner:', error);
        res.status(500).json({ success: false, message: 'Erreur serveur' });
    }
});

// DELETE /api/owners/:id - Désactiver un propriétaire
router.delete('/:id', protect, validate([ownerIdParam]), checkOwnerAccess, async (req: AuthenticatedRequest, res: Response) => {
    try {
        await db.query('UPDATE owners SET is_active = FALSE WHERE id = $1', [req.params.id]);
        res.json({ success: true, message: 'Propriétaire désactivé avec succès' });
    } catch (error) {
        console.error('Error deleting owner:', error);
        res.status(500).json({ success: false, message: 'Erreur serveur' });
    }
});

// POST /api/owners/:id/users - Affecter un utilisateur
router.post('/:id/users', protect, validate(ownerAssignUserRules), checkOwnerAccess, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const ownerId = req.params.id;
        const {
            user_id, role, can_view_finances, can_edit_properties,
            can_manage_tenants, can_manage_contracts, can_validate_payments,
            start_date, end_date
        } = req.body;

        const usersResult = await db.query('SELECT id FROM users WHERE id = $1', [user_id]);
        if (usersResult.rows.length === 0) {
            return res.status(404).json({ success: false, message: 'Utilisateur non trouvé' });
        }

        await db.query(
            `INSERT INTO owner_user (
                owner_id, user_id, role, can_view_finances, can_edit_properties,
                can_manage_tenants, can_manage_contracts, can_validate_payments,
                start_date, end_date, is_active
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, TRUE)
            ON CONFLICT (owner_id, user_id) DO UPDATE SET
                role = EXCLUDED.role, can_view_finances = EXCLUDED.can_view_finances,
                can_edit_properties = EXCLUDED.can_edit_properties,
                can_manage_tenants = EXCLUDED.can_manage_tenants,
                can_manage_contracts = EXCLUDED.can_manage_contracts,
                can_validate_payments = EXCLUDED.can_validate_payments,
                start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date, is_active = TRUE`,
            [
                ownerId, user_id, role || 'viewer', can_view_finances || false,
                can_edit_properties || false, can_manage_tenants || false,
                can_manage_contracts || false, can_validate_payments || false,
                start_date || new Date().toISOString().split('T')[0], end_date || null
            ]
        );
        invalidateOwnerIdsCache(user_id);

        res.status(201).json({ success: true, message: 'Utilisateur affecté avec succès' });
    } catch (error) {
        console.error('Error assigning user to owner:', error);
        res.status(500).json({ success: false, message: 'Erreur serveur' });
    }
});

// DELETE /api/owners/:id/users/:userId - Retirer un utilisateur
router.delete('/:id/users/:userId', protect, validate(ownerRemoveUserRules), checkOwnerAccess, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const { id: ownerId, userId } = req.params;
        await db.query(
            'UPDATE owner_user SET is_active = FALSE, end_date = CURRENT_DATE WHERE owner_id = $1 AND user_id = $2',
            [ownerId, userId]
        );
        // [PERF+SÉCU] Invalider le cache tenantGuard de l'utilisateur retiré
        // pour que la révocation soit effective immédiatement.
        cache.del(`tenant:owners:${userId}`);

        res.json({ success: true, message: 'Utilisateur retiré avec succès' });
    } catch (error) {
        console.error('Error removing user from owner:', error);
        res.status(500).json({ success: false, message: 'Erreur serveur' });
    }
});

// GET /api/owners/:id/properties - Biens d'un propriétaire
router.get('/:id/properties', protect, checkOwnerAccess, async (req: AuthenticatedRequest, res: Response) => {
    try {
        const result = await db.query(
            `SELECT b.*, 
                    (SELECT COUNT(*) FROM lots WHERE building_id = b.id) as total_lots
             FROM buildings b
             WHERE b.owner_id = $1
             ORDER BY b.created_at DESC`,
            [req.params.id]
        );
        res.json({ success: true, properties: result.rows });
    } catch (error) {
        console.error('Error fetching owner properties:', error);
        res.status(500).json({ success: false, message: 'Erreur serveur' });
    }
});

export default router;
