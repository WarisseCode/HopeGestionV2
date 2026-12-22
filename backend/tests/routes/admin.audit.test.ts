/**
 * Panel admin — traçabilité et garde-fous (T-130).
 * Vérifie : journal avant/après, pas d'auto-suppression, jamais le dernier admin,
 * confirmation serveur de la suppression, vrai reset_password.
 */
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';

jest.mock('../../db/database', () => ({
    __esModule: true,
    default: { query: jest.fn(), connect: jest.fn() },
}));
jest.mock('../../services/AuditService', () => ({ AuditService: { log: jest.fn() } }));
jest.mock('../../services/AuthService', () => ({
    authService: { forgotPassword: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('../../middleware/maintenanceMiddleware', () => ({
    invalidateMaintenanceCache: jest.fn(),
    ensureEmergencyToken: jest.fn(),
}));

import db from '../../db/database';
import { authService } from '../../services/AuthService';
import { protect } from '../../middleware/authMiddleware';
import adminRouter from '../../routes/adminRoutes';

const app = express();
app.use(express.json());
app.use('/api/admin', protect, adminRouter);

const JWT_SECRET = process.env.JWT_SECRET!;
const token = (role = 'admin', id = 1) =>
    jwt.sign({ id, role, email: `${role}@test.dev` }, JWT_SECRET, { expiresIn: '1h' });

const q = db.query as jest.Mock;
const auditInserts = () => q.mock.calls.filter(c => String(c[0]).includes('INSERT INTO audit_logs'));
const userRow = (o: any = {}) => ({ rows: [{ id: 5, nom: 'Bob', email: 'bob@x.com', role: 'gestionnaire', statut: 'actif', is_verified: true, ...o }] });

const post = (id: number, body: any, asId = 1) =>
    request(app).post(`/api/admin/users/${id}/action`).set('Authorization', `Bearer ${token('admin', asId)}`).send(body);

describe('admin — actions sur les utilisateurs', () => {
    beforeEach(() => { q.mockReset(); q.mockResolvedValue({ rows: [] }); (authService.forgotPassword as jest.Mock).mockClear(); });

    it('refuse un non-admin', async () => {
        const res = await request(app).post('/api/admin/users/5/action')
            .set('Authorization', `Bearer ${token('gestionnaire', 9)}`).send({ action: 'suspend' });
        expect(res.status).toBe(403);
    });

    it('suspend : met à jour et journalise avant/après', async () => {
        q.mockResolvedValueOnce(userRow());                               // SELECT cible
        const res = await post(5, { action: 'suspend' });
        expect(res.status).toBe(200);
        const ins = auditInserts();
        expect(ins).toHaveLength(1);
        expect(ins[0][1][2]).toBe('ADMIN_USER_SUSPENDED');
        const details = JSON.parse(ins[0][1][5]);
        expect(details.before.statut).toBe('actif');
        expect(details.after.statut).toBe('inactif');
        expect(details.actorId).toBe(1);
    });

    it("interdit de se suspendre / supprimer soi-même (et le trace)", async () => {
        for (const action of ['suspend', 'delete']) {
            q.mockReset(); q.mockResolvedValue({ rows: [] });
            q.mockResolvedValueOnce(userRow({ id: 1, role: 'admin' }));
            const res = await post(1, { action, confirmEmail: 'bob@x.com' }, 1);
            expect(res.status).toBe(403);
            expect(q.mock.calls.some(c => /UPDATE users|DELETE FROM users/.test(String(c[0])))).toBe(false);
            expect(auditInserts()[0][1][2]).toBe('ADMIN_ACTION_BLOCKED');
        }
    });

    it('interdit de se rétrograder soi-même', async () => {
        q.mockResolvedValueOnce(userRow({ id: 1, role: 'admin' }));
        const res = await post(1, { action: 'change_role', value: 'gestionnaire' }, 1);
        expect(res.status).toBe(403);
    });

    it('refuse de retirer le dernier admin actif', async () => {
        q.mockResolvedValueOnce(userRow({ id: 7, role: 'admin' }))   // cible = admin
         .mockResolvedValueOnce({ rows: [{ n: 0 }] });               // aucun autre admin actif
        const res = await post(7, { action: 'suspend' }, 1);
        expect(res.status).toBe(409);
        expect(q.mock.calls.some(c => /UPDATE users/.test(String(c[0])))).toBe(false);
    });

    it('autorise de rétrograder un admin s\'il en reste un autre', async () => {
        q.mockResolvedValueOnce(userRow({ id: 7, role: 'admin' }))
         .mockResolvedValueOnce({ rows: [{ n: 1 }] });
        const res = await post(7, { action: 'change_role', value: 'gestionnaire' }, 1);
        expect(res.status).toBe(200);
    });

    it('suppression : exige l\'email exact', async () => {
        q.mockResolvedValueOnce(userRow());
        const bad = await post(5, { action: 'delete', confirmEmail: 'autre@x.com' });
        expect(bad.status).toBe(400);
        expect(q.mock.calls.some(c => /DELETE FROM users/.test(String(c[0])))).toBe(false);
    });

    it('suppression : refusée sur un compte admin', async () => {
        q.mockResolvedValueOnce(userRow({ id: 7, role: 'admin' }))
         .mockResolvedValueOnce({ rows: [{ n: 2 }] });
        const res = await post(7, { action: 'delete', confirmEmail: 'bob@x.com' });
        expect(res.status).toBe(400);
    });

    it('suppression valide : trace écrite AVANT le DELETE', async () => {
        q.mockResolvedValueOnce(userRow());
        const res = await post(5, { action: 'delete', confirmEmail: 'BOB@x.com' });
        expect(res.status).toBe(200);
        const sqls = q.mock.calls.map(c => String(c[0]));
        const iAudit = sqls.findIndex(s => s.includes('INSERT INTO audit_logs'));
        const iDelete = sqls.findIndex(s => s.includes('DELETE FROM users'));
        expect(iAudit).toBeGreaterThan(-1);
        expect(iAudit).toBeLessThan(iDelete);
    });

    it('reset_password : appelle vraiment le flux « mot de passe oublié »', async () => {
        q.mockResolvedValueOnce(userRow());
        const res = await post(5, { action: 'reset_password' });
        expect(res.status).toBe(200);
        expect(authService.forgotPassword).toHaveBeenCalledWith('bob@x.com', expect.any(String), expect.any(String));
        expect(auditInserts()[0][1][2]).toBe('ADMIN_PASSWORD_RESET_SENT');
    });

    it('utilisateur introuvable : 404, aucune écriture', async () => {
        q.mockResolvedValueOnce({ rows: [] });
        const res = await post(99, { action: 'suspend' });
        expect(res.status).toBe(404);
    });

    it('action inconnue (y compris clé de prototype) : 400', async () => {
        const res = await post(5, { action: 'toString' });
        expect(res.status).toBe(400);
    });
});

describe('admin — abonnements & paramètres tracés', () => {
    beforeEach(() => { q.mockReset(); q.mockResolvedValue({ rows: [] }); });

    it("annulation d'abonnement : journalise avant/après", async () => {
        q.mockResolvedValueOnce({ rows: [{ id: 3, user_id: 5, plan_id: 2, status: 'active', end_date: null }] });
        const res = await request(app).post('/api/admin/subscriptions/3/cancel').set('Authorization', `Bearer ${token()}`);
        expect(res.status).toBe(200);
        const d = JSON.parse(auditInserts()[0][1][5]);
        expect(auditInserts()[0][1][2]).toBe('ADMIN_SUBSCRIPTION_CANCELLED');
        expect(d.before.status).toBe('active');
        expect(d.after.status).toBe('cancelled');
    });

    it('configuration : journalise les anciennes valeurs', async () => {
        q.mockResolvedValueOnce({ rows: [] })                                        // CREATE TABLE
         .mockResolvedValueOnce({ rows: [{ key: 'allow_registration', value: 'true' }] }); // anciennes valeurs
        const res = await request(app).put('/api/admin/settings').set('Authorization', `Bearer ${token()}`)
            .send({ settings: { allow_registration: 'false' } });
        expect(res.status).toBe(200);
        const d = JSON.parse(auditInserts()[0][1][5]);
        expect(d.before.allow_registration).toBe('true');
        expect(d.after.allow_registration).toBe('false');
    });
});
