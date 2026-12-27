/** Relances d'impayés : cloisonnement, et montant relu dans le message de l'assistant. */
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';

jest.mock('../../db/database', () => ({ __esModule: true, default: { query: jest.fn(), connect: jest.fn() } }));
// AuditService importe `pool` depuis index.ts, qui démarrerait toute l'application.
jest.mock('../../services/AuditService', () => ({ AuditService: { log: jest.fn() } }));
jest.mock('../../middleware/permissionMiddleware', () => {
    const passe = () => (_q: unknown, _r: unknown, next: () => void) => next();
    return { __esModule: true, default: { canRead: passe, canWrite: passe, canDelete: passe, canValidate: passe } };
});

import pool from '../../db/database';
import locataireRouter from '../../routes/locataireRoutes';
import { cache } from '../../utils/cache';

const app = express();
app.use(express.json());
app.use('/api/locataires', locataireRouter);
const jeton = `Bearer ${jwt.sign({ id: 7, role: 'gestionnaire', email: 'a@test.dev' }, process.env.JWT_SECRET!, { expiresIn: '1h' })}`;

let requetes: [string, unknown[]][];
const base = (o: { locataire?: boolean; cartes?: unknown } = {}) => {
    requetes = [];
    const query = async (sql: string, params: unknown[] = []) => {
        requetes.push([sql, params]);
        if (sql.includes('FROM owner_user')) return { rows: [{ owner_id: 3 }] };
        if (sql.includes('SELECT t.id FROM tenants')) return { rows: o.locataire === false ? [] : [{ id: 15 }] };
        if (sql.includes('FROM agent_messages')) return { rows: o.cartes === undefined ? [] : [{ cartes: o.cartes }] };
        if (sql.includes('FROM relances')) return { rows: [{ id: 1, tenant_id: 15 }] };
        return { rows: [] };
    };
    (pool.query as jest.Mock).mockReset().mockImplementation(query);
    (pool.connect as jest.Mock).mockReset().mockResolvedValue({ query, release: jest.fn() });
};
const CARTES = [{ titre: 'Relances' }, { messages: [{ locataire_id: 15, montant: '115 000 FCFA', periode: 'décembre 2026' }] }];
const noter = (corps: object, id = '15') => request(app).post(`/api/locataires/${id}/relances`).set('Authorization', jeton).send(corps);
const inserts = () => requetes.filter(([s]) => s.includes('INSERT INTO relances'));

beforeEach(() => { cache.del('tenant:owners:7'); base({ cartes: CARTES }); });

it('enregistre le montant du message, pas celui du navigateur', async () => {
    const r = await noter({ message_id: 9, montant: 1 });
    expect(r.status).toBe(201);
    expect(inserts()[0]![1]).toEqual([15, 7, 9, 'décembre 2026', 115000]);
    expect(requetes.find(([s]) => s.includes('FROM agent_messages'))![1]).toEqual([9, 7]); // message de ce compte seulement
    expect(requetes.find(([s]) => s.includes('SELECT t.id FROM tenants'))![1]).toEqual([15, [3]]);
});
it.each([
    ["locataire d'une autre agence", { locataire: false, cartes: CARTES }],
    ["message d'un autre compte", {}],
    ['locataire absent du message', { cartes: [{ messages: [{ locataire_id: 99, montant: '1 FCFA' }] }] }],
])('%s : 404, rien enregistré', async (_n, o) => {
    base(o);
    expect((await noter({ message_id: 9 })).status).toBe(404);
    expect(inserts()).toHaveLength(0);
});
it('demande invalide : 400', async () => {
    expect((await noter({})).status).toBe(400);
    expect((await noter({ message_id: 9 }, 'abc')).status).toBe(400);
});
it.each(['/relances', '/15/relances'])('lecture %s limitée aux propriétaires du compte', async chemin => {
    const r = await request(app).get('/api/locataires' + chemin).set('Authorization', jeton);
    expect(r.body.relances).toHaveLength(1);
    const [sql, params] = requetes.find(([s]) => s.includes('FROM relances'))!;
    expect(sql).toContain('t.owner_id = ANY');
    expect(params).toContainEqual([3]);
});
