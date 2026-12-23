/** /api/agent — accès, interrupteur, quotas et isolation des conversations. */
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';

jest.mock('../../db/database', () => ({ __esModule: true, default: { query: jest.fn(), connect: jest.fn() } }));
jest.mock('../../services/agent/agent', () => ({ repondre: jest.fn() }));

import pool from '../../db/database';
import agentRouter from '../../routes/agentRoutes';
import { protect } from '../../middleware/authMiddleware';
import { repondre } from '../../services/agent/agent';
import { invalidatePlatformSettings } from '../../utils/platformSettings';

const app = express();
app.use(express.json());
app.use('/api/agent', protect, agentRouter);
const jeton = (role = 'gestionnaire') => `Bearer ${jwt.sign({ id: 7, role, email: 'a@test.dev' }, process.env.JWT_SECRET!, { expiresIn: '1h' })}`;

let requetes: [string, unknown[]][];
const base = (o: { actif?: string; jour?: number; jetons?: number; conversation?: boolean } = {}) => {
    requetes = [];
    const query = async (sql: string, params: unknown[] = []) => {
        requetes.push([sql, params]);
        if (sql.includes('admin_settings')) return { rows: [{ key: 'agent_ia_actif', value: o.actif ?? 'true' }, { key: 'agent_ia_messages_jour', value: '5' }] };
        if (sql.includes('AS jour')) return { rows: [{ jour: o.jour ?? 0, jetons: o.jetons ?? 0 }] };
        if (sql.includes('FROM agent_conversations WHERE id')) return { rows: o.conversation ? [{ id: 3 }] : [] };
        if (sql.includes('INSERT INTO agent_conversations')) return { rows: [{ id: 3 }] };
        if (sql.includes("'assistant', $3")) return { rows: [{ id: 9, role: 'assistant', contenu: params[2], statut: params[10] }] };
        return { rows: [] };
    };
    (pool.query as jest.Mock).mockReset().mockImplementation(query);
    (pool.connect as jest.Mock).mockReset().mockResolvedValue({ query, release: jest.fn() });
};
const envoyer = (corps: object, role?: string) => request(app).post('/api/agent/messages').set('Authorization', jeton(role)).send(corps);

beforeEach(() => {
    process.env.AGENT_API_KEY = 'cle';
    invalidatePlatformSettings();
    base();
    (repondre as jest.Mock).mockReset().mockResolvedValue({ texte: 'Bonjour', texteModele: 'Bonjour', questionMasquee: 'q', cartes: [], outils: [], statut: 'ok', jetonsEntree: 1, jetonsSortie: 1, dureeMs: 5 });
});
afterAll(() => { delete process.env.AGENT_API_KEY; });

it.each(['admin', 'direction', 'proprietaire', 'locataire'])('refuse le rôle %s', async role => {
    expect((await envoyer({ message: 'x' }, role)).status).toBe(403);
    expect(repondre).not.toHaveBeenCalled();
});
it('invisible si éteint par l\'admin, ou sans clé', async () => {
    base({ actif: 'false' });
    expect((await request(app).get('/api/agent/etat').set('Authorization', jeton())).body).toEqual({ actif: false });
    expect((await envoyer({ message: 'x' })).status).toBe(403);
    base(); invalidatePlatformSettings(); process.env.AGENT_API_KEY = '';
    expect((await request(app).get('/api/agent/etat').set('Authorization', jeton())).body).toEqual({ actif: false });
});
it('répond, enregistre et décompte', async () => {
    base({ jour: 2 });
    const r = await envoyer({ message: 'Bonjour ?' });
    expect(r.body).toMatchObject({ conversationId: 3, restants: 2, message: { id: 9, contenu: 'Bonjour' } });
});
it('une panne du modèle ne consomme pas le quota', async () => {
    (repondre as jest.Mock).mockResolvedValue({ texte: 'Indisponible', texteModele: '', questionMasquee: '', cartes: [], outils: [], statut: 'erreur', jetonsEntree: 0, jetonsSortie: 0, dureeMs: 5 });
    expect((await envoyer({ message: 'x' })).body.restants).toBe(5);
});
it.each([[{ jour: 5 }], [{ jetons: 20_000_000 }]])('quota atteint %j : 429, sans appel au modèle', async o => {
    base(o);
    expect((await envoyer({ message: 'x' })).status).toBe(429);
    expect(repondre).not.toHaveBeenCalled();
});
it("conversation d'un autre compte : introuvable", async () => {
    expect((await envoyer({ message: 'x', conversationId: 99 })).status).toBe(404);
    expect(requetes.find(([s]) => s.includes('agent_conversations WHERE id'))![1]).toEqual([99, 7]);
    expect(repondre).not.toHaveBeenCalled();
});
it('message vide ou trop long refusé', async () => {
    expect((await envoyer({ message: '  ' })).status).toBe(400);
    expect((await envoyer({ message: 'a'.repeat(1001) })).status).toBe(400);
});
it('une seule question à la fois', async () => {
    let finir!: (v: unknown) => void;
    (repondre as jest.Mock).mockImplementationOnce(() => new Promise(r => { finir = r; }));
    const premiere = envoyer({ message: 'x' }).then(r => r);
    while (!finir) await new Promise(r => setTimeout(r, 5));
    expect((await envoyer({ message: 'y' })).status).toBe(409);
    finir({ texte: 'a', texteModele: 'a', questionMasquee: '', cartes: [], outils: [], statut: 'ok', jetonsEntree: 0, jetonsSortie: 0, dureeMs: 1 });
    expect((await premiere).status).toBe(200);
});
it("l'avis porte uniquement sur ses propres messages", async () => {
    expect((await request(app).put('/api/agent/messages/9/avis').set('Authorization', jeton()).send({ avis: 1 })).status).toBe(404);
    expect(requetes.at(-1)![1]).toEqual([1, '9', 7]);
    expect((await request(app).put('/api/agent/messages/9/avis').set('Authorization', jeton()).send({ avis: 5 })).status).toBe(400);
});
