/** Panel admin — T-139 : journal d'activité fiable (panne visible, auteur résolu, libellés complets). */
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';

jest.mock('../../db/database', () => ({ __esModule: true, default: { query: jest.fn(), connect: jest.fn() } }));
jest.mock('../../services/AuthService', () => ({ authService: { forgotPassword: jest.fn() } }));
jest.mock('../../middleware/maintenanceMiddleware', () => ({ invalidateMaintenanceCache: jest.fn(), ensureEmergencyToken: jest.fn() }));

import db from '../../db/database';
import { protect } from '../../middleware/authMiddleware';
import adminRouter from '../../routes/adminRoutes';

const app = express();
app.use(express.json());
app.use('/api/admin', protect, adminRouter);
const as = (role: string) => ({ Authorization: `Bearer ${jwt.sign({ id: 2, role, email: 'a@test.dev' }, process.env.JWT_SECRET!, { expiresIn: '1h' })}` });
const auth = as('admin');
const q = db.query as jest.Mock;

beforeEach(() => { q.mockReset(); q.mockResolvedValue({ rows: [{ count: '0' }] }); });

it('panne de base : 500, jamais un faux journal vide', async () => {
    q.mockRejectedValue(new Error('db down'));
    const res = await request(app).get('/api/admin/audit-logs').set(auth);
    expect(res.status).toBe(500);
    expect(res.body.logs).toBeUndefined();
});

it('la recherche porte sur l\'auteur résolu (celui affiché), pas sur « System/Unknown »', async () => {
    await request(app).get('/api/admin/audit-logs?search=awa').set(auth);
    const count = q.mock.calls.find(c => String(c[0]).startsWith('SELECT COUNT(*) FROM audit_logs'))!;
    expect(count[0]).toMatch(/NULLIF\(user_name, 'System\/Unknown'\) ILIKE \$1/);
    expect(count[0]).toMatch(/user_id IN \(SELECT id::text FROM users WHERE email ILIKE \$1\)/);
    expect(count[1]).toEqual(['%awa%']);
});

it('l\'auteur est cherché par clé primaire, jamais en convertissant users.id (T-143)', async () => {
    await request(app).get('/api/admin/audit-logs').set(auth);
    const all = q.mock.calls.map(c => String(c[0])).join('\n');
    expect(all).not.toContain('au.id::text');
    expect(all).toContain('audit_logs.user_id::int');
});

it('fil d\'activité : renvoie l\'action brute et la date exacte', async () => {
    q.mockResolvedValue({ rows: [{ id: 'x', action: 'LOGIN', actor: 'awa@ex.com', created_at: '2026-12-22T10:19:26.000Z' }] });
    const res = await request(app).get('/api/admin/stats/activity').set(auth);
    expect(res.body.activity[0]).toMatchObject({ user: 'awa@ex.com', rawAction: 'LOGIN', createdAt: '2026-12-22T10:19:26.000Z' });
});

describe('période et raccourcis (T-140)', () => {
    const call = (start: string) => q.mock.calls.find(c => String(c[0]).trim().startsWith(start))!;
    const url = '/api/admin/audit-logs?from=2026-12-21T23:00:00.000Z&to=2026-12-22T23:00:00.000Z';

    it('période, raccourci et recherche : paramètres alignés, fin exclue', async () => {
        await request(app).get(`${url}&watch=denied&search=x`).set(auth);
        const [sql, params] = call('SELECT COUNT(*) FROM audit_logs');
        expect(sql).toMatch(/created_at >= \$1 AND created_at < \$2 AND action = ANY\(\$3\)[\s\S]*ILIKE \$4/);
        expect(params).toEqual(['2026-12-21T23:00:00.000Z', '2026-12-22T23:00:00.000Z', ['ADMIN_ACCESS_DENIED', 'ADMIN_ACTION_BLOCKED'], '%x%']);
    });

    it('compteurs : suivent la période, pas les autres filtres, et masquent les admins à la direction', async () => {
        await request(app).get(`${url}&watch=denied&search=x`).set(as('direction'));
        const [sql, params] = call('SELECT COUNT(*) FILTER');
        expect(sql).toContain("role = 'admin'");
        expect(sql).not.toContain('ILIKE');
        expect(params).toHaveLength(6); // 2 bornes + 4 groupes
    });

    it('compteurs en panne : null (inconnu), la liste reste servie', async () => {
        q.mockImplementation(async (sql: string) => {
            if (sql.includes('FILTER')) throw new Error('boom');
            return { rows: [{ count: '3' }] };
        });
        const res = await request(app).get(url).set(auth);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ total: 3, watchCounts: null });
    });

    it.each(['from=hier', 'to=abc', 'watch=tout', 'watch=constructor'])('%s : 400, aucun filtre ignoré en silence', async (qs) => {
        const res = await request(app).get(`/api/admin/audit-logs?${qs}`).set(auth);
        expect(res.status).toBe(400);
    });
});

describe('export et alertes de connexion (T-141)', () => {
    const exportLog = () => q.mock.calls.find(c => String(c[0]).includes('INSERT INTO audit_logs'));

    it('un export est tracé avec son nombre de lignes ; une consultation ne l\'est pas', async () => {
        await request(app).get('/api/admin/audit-logs').set(auth);
        expect(exportLog()).toBeUndefined();
        await request(app).get('/api/admin/audit-logs?export=1&watch=denied').set(as('direction'));
        expect(exportLog()![1][2]).toBe('ADMIN_AUDIT_EXPORTED');
        expect(JSON.parse(exportLog()![1][5])).toMatchObject({ rows: 1, watch: 'denied', actorRole: 'direction' });
    });

    it('alertes : comptes administrateurs masqués à la direction, visibles pour l\'admin', async () => {
        const url = '/api/admin/audit-logs/login-alerts';
        await request(app).get(url).set(as('direction'));
        expect(String(q.mock.calls.at(-1)![0])).toContain("role = 'admin'");
        await request(app).get(url).set(auth);
        expect(String(q.mock.calls.at(-1)![0])).not.toContain("role = 'admin'");
        expect((await request(app).get(url).set(as('gestionnaire'))).status).toBe(403);
    });

    it('alertes en panne : 500, pas « aucune alerte »', async () => {
        q.mockRejectedValue(new Error('db down'));
        expect((await request(app).get('/api/admin/audit-logs/login-alerts').set(auth)).status).toBe(500);
    });
});

// Garde-fou : une action journalisée sans libellé réapparaîtrait en nom technique à l'écran.
it('chaque action écrite en dur dans le code a un libellé français', () => {
    const root = path.join(__dirname, '../..');
    const labels = fs.readFileSync(path.join(root, '../frontend/src/utils/auditLabels.ts'), 'utf8');
    const found = new Set<string>();
    for (const dir of ['routes', 'services', 'middleware']) {
        for (const f of fs.readdirSync(path.join(root, dir)).filter(n => n.endsWith('.ts'))) {
            const src = fs.readFileSync(path.join(root, dir, f), 'utf8');
            for (const m of src.matchAll(/['"]((?:ADMIN|MAINTENANCE)_[A-Z_]+)['"]/g)) found.add(m[1]!);
            for (const m of src.matchAll(/action: ([^\n,]*)/g)) {
                for (const a of m[1]!.matchAll(/'([A-Z]+(?:_[A-Z]+)*)'/g)) found.add(a[1]!);
            }
        }
    }
    found.delete('MAINTENANCE_MODE'); // code d'erreur renvoyé au client, pas une action
    expect(found.size).toBeGreaterThan(35);
    const missing = [...found].filter(a => !new RegExp(`^  ${a}:`, 'm').test(labels));
    expect(missing).toEqual([]);
});
