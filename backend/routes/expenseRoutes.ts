import { Router, Response } from 'express';
import path from 'path';
import fs from 'fs-extra';
import crypto from 'crypto';
// ⚠️ RÈGLE ARCHITECTURE : Ne jamais utiliser pool.query() directement dans ce fichier.
// Toutes les requêtes doivent passer par req.dbClient fourni par tenantGuard.
// L'utilisation de pool.query() contournerait le Row-Level Security (RLS).
import { body, param } from 'express-validator';
import { AuthenticatedRequest, protect } from '../middleware/authMiddleware';
import permissions from '../middleware/permissionMiddleware';
import { tenantGuard } from '../middleware/tenantGuard';
import { handleUploadErrors, upload } from '../middleware/uploadMiddleware';
import { validate } from '../middleware/validate';
import { uploadToSpaces } from '../services/spacesUploadService';
import { cache } from '../utils/cache';
// Filtre d'isolation par propriétaire : version unique et testée (utils/ownerScope.ts).
import { getValidOwnerIds, scopeExpenseByOwner } from '../utils/ownerScope';

// Champs multipart (parsés par multer) : montant > 0, date et catégorie requis.
const expenseCreateRules = [
    body('amount').notEmpty().withMessage('Le montant est obligatoire').bail().isFloat({ gt: 0 }).withMessage('Montant invalide (> 0)'),
    body('date_expense').notEmpty().withMessage('La date est obligatoire').bail().isISO8601().withMessage('Date invalide (ISO 8601)'),
    body('category').notEmpty().withMessage('La catégorie est obligatoire').bail().isString().isLength({ max: 100 }).withMessage('Catégorie invalide'),
    body('building_id').optional({ nullable: true, checkFalsy: true }).isInt({ min: 1 }).withMessage('building_id invalide'),
    body('lot_id').optional({ nullable: true, checkFalsy: true }).isInt({ min: 1 }).withMessage('lot_id invalide'),
    body('owner_id').optional({ nullable: true, checkFalsy: true }).isInt({ min: 1 }).withMessage('owner_id invalide'),
    body('description').optional({ nullable: true }).isString().isLength({ max: 1000 }).withMessage('Description trop longue'),
    body('supplier_name').optional({ nullable: true }).isString().isLength({ max: 200 }).withMessage('Fournisseur invalide'),
];
const categoryCreateRules = [
    body('name').isString().withMessage('Nom invalide').bail().customSanitizer((v: string) => v.trim().replace(/\s+/g, ' '))
        .isLength({ min: 2, max: 60 }).withMessage('Le nom doit contenir entre 2 et 60 caractères'),
    body('is_deductible').isBoolean({ strict: true }).withMessage('Valeur invalide'),
];
const expenseIdParam = [param('id').isInt({ min: 1 }).withMessage('Identifiant invalide')];

const spacesConfigured = !!(
    process.env.SPACES_KEY &&
    process.env.SPACES_SECRET &&
    process.env.SPACES_ENDPOINT &&
    process.env.SPACES_BUCKET
);

const router = Router();

// Protect all routes with auth check and RLS context
router.use(protect);
router.use(tenantGuard);

// GET /api/expenses - List expenses
router.get('/', permissions.canRead('finance'), async (req: AuthenticatedRequest, res: Response) => {
    try {
        const dbClient = (req as any).dbClient;
        const { building_id, category, start_date, end_date } = req.query;
        
        let query = `
            SELECT e.*, 
                   b.nom as building_name,
                   l.ref_lot,
                   ep.name as category_label
            FROM expenses e
            LEFT JOIN buildings b ON e.building_id = b.id
            LEFT JOIN lots l ON e.lot_id = l.id
            LEFT JOIN expense_categories ep ON e.category = ep.name
            WHERE 1=1
        `;
        
        const params: any[] = [];
        query += scopeExpenseByOwner(req, params);
        let pIdx = params.length + 1;

        if (building_id) {
            query += ` AND e.building_id = $${pIdx++}`;
            params.push(building_id);
        }
        if (category) {
            query += ` AND e.category = $${pIdx++}`;
            params.push(category);
        }
        if (start_date) {
            query += ` AND e.date_expense >= $${pIdx++}`;
            params.push(start_date);
        }
        if (end_date) {
            query += ` AND e.date_expense <= $${pIdx++}`;
            params.push(end_date);
        }
        
        query += ` ORDER BY e.date_expense DESC, e.created_at DESC`;
        
        const result = await dbClient.query(query, params);
        res.json(result.rows);
    } catch (error) {
        console.error('Error fetching expenses:', error);
        res.status(500).json({ message: 'Erreur serveur' });
    }
});

// GET /api/expenses/categories - Catégories du système, plus celles de l'agence
router.get('/categories', async (req: AuthenticatedRequest, res: Response) => {
    try {
        const dbClient = (req as any).dbClient;
        // id négatif pour les catégories de l'agence : les deux tables ont leurs propres numéros, et
        // l'application mobile lit cette même liste. Une catégorie existe une fois par propriétaire :
        // on la regroupe par nom.
        const result = await dbClient.query(`
            SELECT id, name, is_deductible, FALSE AS perso FROM expense_categories WHERE NOT masquee
            UNION ALL
            SELECT -MIN(id), MIN(name), bool_and(is_deductible), TRUE FROM expense_categories_perso
             WHERE owner_id = ANY($1::int[]) GROUP BY lower(name)
            ORDER BY name`, [getValidOwnerIds(req)]);
        // « Autre » ferme la liste.
        res.json([...result.rows.filter((c: any) => c.name !== 'Autre'), ...result.rows.filter((c: any) => c.name === 'Autre')]);
    } catch (error) {
        console.error('Error fetching expense categories:', error);
        res.status(500).json({ message: 'Erreur serveur' });
    }
});

// POST /api/expenses/categories - Ajouter une catégorie, valable pour tous les propriétaires du compte
router.post('/categories', permissions.canWrite('finance'), validate(categoryCreateRules), async (req: AuthenticatedRequest, res: Response) => {
    try {
        const dbClient = (req as any).dbClient;
        const ownerIds = getValidOwnerIds(req);
        const { name, is_deductible } = req.body;
        if (ownerIds.length === 0) return res.status(422).json({ message: "Ajoutez d'abord un propriétaire à votre compte." });
        const existe = await dbClient.query(`
            SELECT name FROM expense_categories WHERE NOT masquee AND lower(name) = lower($1::varchar)
            UNION ALL
            SELECT name FROM expense_categories_perso WHERE owner_id = ANY($2::int[]) AND lower(name) = lower($1::varchar) LIMIT 1`, [name, ownerIds]);
        if (existe.rows.length) return res.status(409).json({ message: `La catégorie « ${existe.rows[0].name} » existe déjà.` });
        const r = await dbClient.query(`
            INSERT INTO expense_categories_perso (owner_id, user_id, name, is_deductible)
            SELECT o, $2::int, $3::varchar, $4::boolean FROM unnest($1::int[]) o
            ON CONFLICT DO NOTHING RETURNING id`, [ownerIds, req.userId, name, is_deductible]);
        // Aucune ligne : un collègue vient de créer la même au même instant.
        if (!r.rows.length) return res.status(409).json({ message: `La catégorie « ${name} » existe déjà.` });
        res.status(201).json({ id: -Math.min(...r.rows.map((x: { id: number }) => x.id)), name, is_deductible, perso: true });
    } catch (error) {
        console.error('Error creating expense category:', error);
        res.status(500).json({ message: 'Erreur serveur' });
    }
});

// DELETE /api/expenses/categories/:id - Retirer une catégorie de l'agence. Les dépenses gardent leur libellé.
router.delete('/categories/:id', permissions.canWrite('finance'), validate(expenseIdParam), async (req: AuthenticatedRequest, res: Response) => {
    try {
        const r = await (req as any).dbClient.query(`
            DELETE FROM expense_categories_perso WHERE owner_id = ANY($1::int[])
               AND lower(name) = (SELECT lower(name) FROM expense_categories_perso WHERE id = $2 AND owner_id = ANY($1::int[]))
            RETURNING id`, [getValidOwnerIds(req), req.params.id]);
        if (!r.rows.length) return res.status(404).json({ message: 'Catégorie introuvable ou accès refusé' });
        res.json({ message: 'Catégorie supprimée' });
    } catch (error) {
        console.error('Error deleting expense category:', error);
        res.status(500).json({ message: 'Erreur serveur' });
    }
});

// POST /api/expenses - Create expense (with optional proof upload)
router.post('/', permissions.canWrite('finance'), upload.single('proof'), handleUploadErrors, validate(expenseCreateRules), async (req: AuthenticatedRequest, res: Response) => {
    try {
        const dbClient = (req as any).dbClient;
        const resolvedOwnerId = (req as any).resolvedOwnerId;
        const validOwnerIds: number[] = (req as any).validOwnerIds || [];

        const {
            building_id,
            lot_id,
            category,
            description,
            amount,
            date_expense,
            supplier_name
        } = req.body;

        // Validation simple
        if (!amount || !date_expense || !category) {
            return res.status(400).json({ message: 'Champs obligatoires manquants' });
        }

        // [SÉCURITÉ/RLS] Déterminer l'owner réel de la dépense. resolvedOwnerId est null pour un
        // gestionnaire multi-propriétaires → écrire owner_id NULL violait la WITH CHECK (42501).
        // Ordre de priorité : owner dérivé de l'immeuble > du lot > owner_id du body (validé) > resolvedOwnerId.
        let ownerId: number | null = null;
        if (building_id) {
            const r = await dbClient.query('SELECT owner_id FROM buildings WHERE id = $1', [building_id]);
            if (r.rows.length === 0) {
                return res.status(404).json({ message: 'Immeuble introuvable ou accès refusé' });
            }
            ownerId = r.rows[0].owner_id;
        } else if (lot_id) {
            const r = await dbClient.query(
                'SELECT b.owner_id FROM lots lo JOIN buildings b ON lo.building_id = b.id WHERE lo.id = $1',
                [lot_id]
            );
            if (r.rows.length === 0) {
                return res.status(404).json({ message: 'Lot introuvable ou accès refusé' });
            }
            ownerId = r.rows[0].owner_id;
        } else if (req.body.owner_id) {
            // owner_id fourni par le client : ne JAMAIS faire confiance aveuglément — vérifier
            // qu'il fait partie des propriétaires gérés par l'utilisateur (anti-IDOR).
            const candidate = parseInt(req.body.owner_id, 10);
            if (!validOwnerIds.includes(candidate)) {
                return res.status(403).json({ message: 'Propriétaire non autorisé.' });
            }
            ownerId = candidate;
        } else {
            ownerId = resolvedOwnerId ?? null;
        }

        if (!ownerId) {
            return res.status(422).json({ message: 'Sélectionnez un immeuble ou un propriétaire pour cette dépense.' });
        }

        // Handle uploaded proof file
        let proofUrl: string | null = req.body.proof_url || null;
        if (req.file) {
            if (spacesConfigured) {
                proofUrl = await uploadToSpaces(req.file, 'expenses');
            } else {
                // Fallback local (dev uniquement)
                const localDir = path.join(__dirname, '../../uploads/expenses');
                await fs.ensureDir(localDir);
                const uniqueName = `${crypto.randomBytes(16).toString('hex')}${path.extname(req.file.originalname)}`;
                await fs.writeFile(path.join(localDir, uniqueName), req.file.buffer);
                proofUrl = `/uploads/expenses/${uniqueName}`;
            }
        }

        // Transaction : on positionne le contexte RLS (transaction-local) sur l'owner dérivé
        // pour que la WITH CHECK de la policy expenses accepte l'INSERT même en multi-owner.
        await dbClient.query('BEGIN');
        try {
            await dbClient.query(`SELECT set_config('app.current_owner_id', $1, true)`, [String(ownerId)]);
            const result = await dbClient.query(`
                INSERT INTO expenses (
                    building_id, lot_id, owner_id, category, description,
                    amount, date_expense, supplier_name, status, proof_url, is_deductible
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'paid', $9,
                    (SELECT bool_and(is_deductible) FROM expense_categories_perso WHERE owner_id = ANY($10::int[]) AND lower(name) = lower($4::varchar)))
                RETURNING *
            `, [
                building_id || null,
                lot_id || null,
                ownerId,
                category,
                description || '',
                amount,
                date_expense,
                supplier_name || '',
                proofUrl,
                validOwnerIds
            ]);
            await dbClient.query('COMMIT');
            cache.invalidatePrefix('dashboard:');
            res.status(201).json(result.rows[0]);
        } catch (txErr) {
            await dbClient.query('ROLLBACK');
            throw txErr;
        }
    } catch (error) {
        console.error('Error creating expense:', error);
        res.status(500).json({ message: 'Erreur serveur' });
    }
});

// DELETE /api/expenses/:id
router.delete('/:id', permissions.canWrite('finance'), validate(expenseIdParam), async (req: AuthenticatedRequest, res: Response) => {
    try {
        const dbClient = (req as any).dbClient;
        const { id } = req.params;
        
        const params: any[] = [id];
        const ownerClause = scopeExpenseByOwner(req, params, 'expenses');
        const result = await dbClient.query(`DELETE FROM expenses WHERE id = $1${ownerClause} RETURNING id`, params);
        if (result.rowCount === 0) {
             return res.status(404).json({ message: 'Dépense introuvable ou accès refusé' });
        }
        cache.invalidatePrefix('dashboard:');
        res.json({ message: 'Dépense supprimée' });
    } catch (error) {
        console.error('Error deleting expense:', error);
        res.status(500).json({ message: 'Erreur serveur' });
    }
});

export default router;
