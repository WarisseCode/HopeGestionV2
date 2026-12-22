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
const auth = { Authorization: `Bearer ${jwt.sign({ id: 2, role: 'admin', email: 'a@test.dev' }, process.env.JWT_SECRET!, { expiresIn: '1h' })}` };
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
    expect(count[0]).toMatch(/NULLIF\(audit_logs\.user_name, 'System\/Unknown'\)[\s\S]*ILIKE \$1/);
    expect(count[1]).toEqual(['%awa%']);
});

it('fil d\'activité : renvoie l\'action brute et la date exacte', async () => {
    q.mockResolvedValue({ rows: [{ id: 'x', action: 'LOGIN', actor: 'awa@ex.com', created_at: '2026-12-22T10:19:26.000Z' }] });
    const res = await request(app).get('/api/admin/stats/activity').set(auth);
    expect(res.body.activity[0]).toMatchObject({ user: 'awa@ex.com', rawAction: 'LOGIN', createdAt: '2026-12-22T10:19:26.000Z' });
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
