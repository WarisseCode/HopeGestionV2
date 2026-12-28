// backend/routes/relanceRoutes.ts
// Page « Relances » du gestionnaire. Le navigateur n'envoie que des numéros de locataires :
// montants, textes et destinataires sont recalculés par RelancesService.
import { Router, Response } from 'express';
import { body } from 'express-validator';
import { AuthenticatedRequest } from '../middleware/authMiddleware';
import permissions from '../middleware/permissionMiddleware';
import { tenantGuard } from '../middleware/tenantGuard';
import { validate } from '../middleware/validate';
import { getEffectiveOwnerIds } from '../utils/ownerScope';
import { Canal, listerRelances, relancer } from '../services/RelancesService';

const router = Router();

const cibles = [
    body('cibles').isArray({ min: 1, max: 500 }).withMessage('Choisissez au moins un locataire'),
    body('cibles.*.tenant_id').isInt({ min: 1 }).withMessage('Locataire invalide').toInt(),
    body('cibles.*.type').isIn(['retard', 'proche']).withMessage('Type de relance invalide'),
    body('precedents').optional().isBoolean({ strict: true }).withMessage('Valeur invalide'),
];

// GET /api/relances?precedents=0 - Locataires en retard et échéances des 7 prochains jours
router.get('/', permissions.canRead('finance'), tenantGuard, async (req: AuthenticatedRequest, res: Response) => {
    try {
        res.json({ relances: await listerRelances((req as any).dbClient, getEffectiveOwnerIds(req), req.userId!, req.query.precedents !== '0') });
    } catch (error) {
        console.error('Error listing reminders:', error);
        res.status(500).json({ message: 'Erreur serveur' });
    }
});

const envoyer = (canal: Canal) => async (req: AuthenticatedRequest, res: Response) => {
    try {
        res.status(201).json(await relancer((req as any).dbClient, getEffectiveOwnerIds(req), req.userId!, req.body.cibles, req.body.precedents !== false, canal));
    } catch (error) {
        console.error('Error sending reminders:', error);
        res.status(500).json({ message: 'Erreur serveur' });
    }
};
// POST /api/relances/notifications - Écrire aux locataires dans HopeGestion : droit de modification exigé.
router.post('/notifications', permissions.canWrite('locataires'), permissions.canRead('finance'), tenantGuard, validate(cibles), envoyer('notification'));
// POST /api/relances/whatsapp - Trace d'un message ouvert dans WhatsApp ; un agent de recouvrement, en lecture seule, doit pouvoir la laisser.
router.post('/whatsapp', permissions.canRead('locataires'), permissions.canRead('finance'), tenantGuard, validate(cibles), envoyer('whatsapp'));

export default router;
