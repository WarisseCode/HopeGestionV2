/** Historique des relances : cloisonnement. */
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
const base = () => {
    requetes = [];
    const query = async (sql: string, params: unknown[] = []) => {
        requetes.push([sql, params]);
        if (sql.includes('FROM owner_user')) return { rows: [{ owner_id: 3 }] };
        if (sql.includes('FROM relances')) return { rows: [{ id: 1, tenant_id: 15 }] };
        return { rows: [] };
    };
    (pool.query as jest.Mock).mockReset().mockImplementation(query);
    (pool.connect as jest.Mock).mockReset().mockResolvedValue({ query, release: jest.fn() });
};
beforeEach(() => { cache.del('tenant:owners:7'); base(); });

it.each(['/relances', '/15/relances'])('lecture %s limitée aux propriétaires du compte', async chemin => {
    const r = await request(app).get('/api/locataires' + chemin).set('Authorization', jeton);
    expect(r.body.relances).toHaveLength(1);
    const [sql, params] = requetes.find(([s]) => s.includes('FROM relances'))!;
    expect(sql).toContain('t.owner_id = ANY');
    expect(params).toContainEqual([3]);
});
