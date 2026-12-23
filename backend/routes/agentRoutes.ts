// Assistant IA des gestionnaires (lecture seule).
//
// PAS de tenantGuard ici : il réserve une connexion à la base jusqu'à la fin de la réponse, or
// on attend le modèle plusieurs secondes ; vingt questions simultanées bloqueraient tout le site.
// Le cloisonnement des données est assuré par les routes que l'agent appelle avec le jeton de
// l'utilisateur ; celui des conversations, par le filtre user_id de chaque requête ci-dessous.
import { Router, Response, NextFunction } from 'express';
import axios from 'axios';
import { body, param } from 'express-validator';
import pool from '../db/database';
import { AuthenticatedRequest } from '../middleware/authMiddleware';
import { validate } from '../middleware/validate';
import { getAgentSettings } from '../utils/platformSettings';
import { appelerModele, configModele, modeleConfigure } from '../services/agent/gateway';
import { Echange, repondre } from '../services/agent/agent';
import { ErreurApi } from '../services/agent/outils';

const router = Router();
const FUSEAU = 'Africa/Porto-Novo'; // « par jour » = jour du Bénin, quel que soit le fuseau du serveur
const COLONNES = 'id, role, contenu, cartes, statut, avis, created_at';

router.use((req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (req.userRole !== 'gestionnaire') return res.status(403).json({ message: "L'assistant est réservé aux gestionnaires." });
    next();
});

/** Réponses du jour pour cet utilisateur, et jetons du mois pour toute la plateforme. Les pannes ne comptent pas dans le quota. */
async function consommation(userId: number): Promise<{ jour: number; jetonsMois: number }> {
    const r = await pool.query(
        `SELECT
            (SELECT COUNT(*) FROM agent_messages
              WHERE user_id = $1 AND role = 'assistant' AND statut <> 'erreur'
                AND created_at >= date_trunc('day', NOW() AT TIME ZONE '${FUSEAU}') AT TIME ZONE '${FUSEAU}')::int AS jour,
            (SELECT COALESCE(SUM(jetons_entree + jetons_sortie), 0) FROM agent_messages
              WHERE created_at >= date_trunc('month', NOW() AT TIME ZONE '${FUSEAU}') AT TIME ZONE '${FUSEAU}')::float8 AS jetons`,
        [userId]
    );
    return { jour: r.rows[0].jour, jetonsMois: r.rows[0].jetons };
}

// GET /api/agent/etat — l'écran affiche le bouton seulement si actif
router.get('/etat', async (req: AuthenticatedRequest, res: Response) => {
    try {
        const reglages = await getAgentSettings();
        if (!reglages.actif || !modeleConfigure()) return res.json({ actif: false });
        const { jour } = await consommation(req.userId!);
        res.json({ actif: true, limite: reglages.messagesJour, restants: Math.max(0, reglages.messagesJour - jour) });
    } catch (error) {
        console.error('[AGENT] état:', (error as Error).message);
        res.status(500).json({ message: 'Erreur serveur' });
    }
});

// GET /api/agent/conversation — dernière conversation de l'utilisateur
router.get('/conversation', async (req: AuthenticatedRequest, res: Response) => {
    try {
        const conv = await pool.query('SELECT id FROM agent_conversations WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 1', [req.userId]);
        if (!conv.rows.length) return res.json({ conversationId: null, messages: [] });
        const id = conv.rows[0].id;
        const m = await pool.query(
            `SELECT * FROM (SELECT ${COLONNES} FROM agent_messages WHERE conversation_id = $1 AND user_id = $2 ORDER BY id DESC LIMIT 50) d ORDER BY id`,
            [id, req.userId]
        );
        res.json({ conversationId: id, messages: m.rows });
    } catch (error) {
        console.error('[AGENT] conversation:', (error as Error).message);
        res.status(500).json({ message: 'Erreur serveur' });
    }
});

/** Derniers échanges complets et vérifiés. Une réponse refusée n'est jamais redonnée au modèle. */
async function historique(conversationId: number, userId: number): Promise<Echange[]> {
    const r = await pool.query(
        `SELECT role, contenu_modele, statut FROM agent_messages
          WHERE conversation_id = $1 AND user_id = $2 ORDER BY id DESC LIMIT 12`, [conversationId, userId]);
    const echanges: Echange[] = [];
    const lignes = r.rows.reverse();
    for (let i = 1; i < lignes.length; i++) {
        const [q, a] = [lignes[i - 1], lignes[i]];
        if (q.role === 'user' && a.role === 'assistant' && a.statut === 'ok' && q.contenu_modele && a.contenu_modele) {
            echanges.push({ question: q.contenu_modele, reponse: a.contenu_modele });
        }
    }
    return echanges.slice(-3);
}

// Une question à la fois par personne : sinon plusieurs envois simultanés dépasseraient le quota.
const enCours = new Set<number>();

const messageRules = [
    body('message').isString().trim().isLength({ min: 1, max: 1000 }).withMessage('Votre message doit contenir entre 1 et 1000 caractères.'),
    body('conversationId').optional({ nullable: true }).isInt({ min: 1 }).withMessage('Conversation invalide').toInt(),
];

// POST /api/agent/messages — poser une question
router.post('/messages', validate(messageRules), async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.userId!;
    if (enCours.has(userId)) return res.status(409).json({ message: 'Une réponse est déjà en préparation.' });
    enCours.add(userId);
    try {
        const reglages = await getAgentSettings();
        if (!reglages.actif || !modeleConfigure()) return res.status(403).json({ message: "L'assistant n'est pas activé." });
        const { jour, jetonsMois } = await consommation(userId);
        if (jour >= reglages.messagesJour) {
            return res.status(429).json({ message: `Vous avez utilisé vos ${reglages.messagesJour} questions du jour. Elles reviennent demain.` });
        }
        if (jetonsMois >= reglages.jetonsMois) {
            return res.status(429).json({ message: "L'assistant a atteint sa limite du mois. Il reviendra le 1er du mois prochain." });
        }

        const question = String(req.body.message);
        let conversationId: number | null = req.body.conversationId ?? null;
        if (conversationId) {
            const c = await pool.query('SELECT id FROM agent_conversations WHERE id = $1 AND user_id = $2', [conversationId, userId]);
            if (!c.rows.length) return res.status(404).json({ message: 'Conversation introuvable.' });
        }

        const api = async (chemin: string) => {
            const r = await axios.get(`http://127.0.0.1:${process.env.PORT || 5000}/api${chemin}`, {
                // X-Forwarded-For : la limite de requêtes reste comptée sur l'adresse du
                // gestionnaire, pas sur celle du serveur (qui serait partagée par tous).
                headers: { Authorization: req.headers.authorization ?? '', 'X-Forwarded-For': req.ip ?? '' },
                timeout: 15_000, proxy: false, validateStatus: () => true,
            }).catch(() => { throw new ErreurApi(0); });
            if (r.status !== 200) throw new ErreurApi(r.status);
            return r.data;
        };
        const rep = await repondre({
            question, api, appeler: appelerModele,
            historique: conversationId ? await historique(conversationId, userId) : [],
        });

        // Question et réponse sont enregistrées ensemble, une fois la réponse connue.
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            if (conversationId) {
                await client.query('UPDATE agent_conversations SET updated_at = NOW() WHERE id = $1', [conversationId]);
            } else {
                const c = await client.query('INSERT INTO agent_conversations (user_id, titre) VALUES ($1, $2) RETURNING id', [userId, question.slice(0, 80)]);
                conversationId = c.rows[0].id;
            }
            await client.query(
                `INSERT INTO agent_messages (conversation_id, user_id, role, contenu, contenu_modele) VALUES ($1, $2, 'user', $3, $4)`,
                [conversationId, userId, question, rep.questionMasquee || null]);
            const a = await client.query(
                `INSERT INTO agent_messages (conversation_id, user_id, role, contenu, contenu_modele, cartes, outils, modele, jetons_entree, jetons_sortie, duree_ms, statut)
                 VALUES ($1, $2, 'assistant', $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING ${COLONNES}`,
                [conversationId, userId, rep.texte, rep.texteModele || null, JSON.stringify(rep.cartes), JSON.stringify(rep.outils),
                    configModele().modele, rep.jetonsEntree, rep.jetonsSortie, rep.dureeMs, rep.statut]);
            await client.query('COMMIT');
            const restants = Math.max(0, reglages.messagesJour - jour - (rep.statut === 'erreur' ? 0 : 1));
            res.json({ conversationId, message: a.rows[0], restants });
        } catch (e) {
            await client.query('ROLLBACK');
            throw e;
        } finally {
            client.release();
        }
    } catch (error) {
        console.error('[AGENT] message:', (error as Error).message);
        res.status(500).json({ message: "L'assistant est momentanément indisponible." });
    } finally {
        enCours.delete(userId);
    }
});

const avisRules = [
    param('id').isInt({ min: 1 }).withMessage('Message invalide'),
    body('avis').isIn([1, -1]).withMessage('Avis invalide').toInt(),
];

// PUT /api/agent/messages/:id/avis — réponse utile (1) ou non (-1)
router.put('/messages/:id/avis', validate(avisRules), async (req: AuthenticatedRequest, res: Response) => {
    try {
        const r = await pool.query(
            `UPDATE agent_messages SET avis = $1 WHERE id = $2 AND user_id = $3 AND role = 'assistant' RETURNING id`,
            [req.body.avis, req.params.id, req.userId]);
        if (!r.rows.length) return res.status(404).json({ message: 'Message introuvable.' });
        res.json({ message: 'Merci pour votre avis.' });
    } catch (error) {
        console.error('[AGENT] avis:', (error as Error).message);
        res.status(500).json({ message: 'Erreur serveur' });
    }
});

export default router;
