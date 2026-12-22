/**
 * Panel admin — T-138 : synthèse des abonnements (GET /api/admin/subscriptions/overview).
 * Lecture seule, accessible à l'admin et à la direction, jamais à un autre rôle.
 */
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';

jest.mock('../../db/database', () => ({ __esModule: true, default: { query: jest.fn(), connect: jest.fn() } }));
jest.mock('../../services/AuditService', () => ({ AuditService: { log: jest.fn() } }));
jest.mock('../../services/AuthService', () => ({ authService: { forgotPassword: jest.fn() } }));
jest.mock('../../middleware/maintenanceMiddleware', () => ({ invalidateMaintenanceCache: jest.fn(), ensureEmergencyToken: jest.fn() }));
jest.mock('../../utils/platformSettings', () => ({
    invalidatePlatformSettings: jest.fn(),
    isRegistrationOpen: jest.fn().mockResolvedValue(true),
    isEmailVerificationRequired: jest.fn().mockResolvedValue(true),
}));

import db from '../../db/database';
import { protect } from '../../middleware/authMiddleware';
import adminRouter from '../../routes/adminRoutes';

const app = express();
app.use(express.json());
app.use('/api/admin', protect, adminRouter);

const token = (role: string) => jwt.sign({ id: 2, role, email: `${role}@test.dev` }, process.env.JWT_SECRET!, { expiresIn: '1h' });
const auth = (role: string) => ({ Authorization: `Bearer ${token(role)}` });
const q = db.query as jest.Mock;
const sqls = () => q.mock.calls.map(c => String(c[0]));

// Réponses simulées, reconnues par la forme de la requête SQL.
function mockOverview() {
    q.mockImplementation(async (sql: string) => {
        if (/AS paying_active/.test(sql)) {
            return { rows: [{ paying_active: '12', expiring_7: '3', expiring_30: '5', expired: '2', pending_payment: '4' }] };
        }
        if (/AS this_month/.test(sql)) return { rows: [{ this_month: '45000.00', last_month: '30000.00' }] };
        if (/status = 'failed'/.test(sql)) return { rows: [{ n: '1' }] };
        if (/is_expired/.test(sql)) {
            return { rows: [
                { id: 7, user_name: 'Awa K.', user_email: 'awa@ex.com', plan_name: 'Pro', expires_at: '2026-12-01T00:00:00Z', is_expired: true },
                { id: 9, user_name: 'Koffi M.', user_email: 'koffi@ex.com', plan_name: 'Enterprise', expires_at: '2026-12-25T00:00:00Z', is_expired: false },
            ] };
        }
        return { rows: [] };
    });
}

beforeEach(() => { q.mockReset(); q.mockResolvedValue({ rows: [] }); (db.connect as jest.Mock).mockReset(); jest.clearAllMocks(); });

describe('GET /subscriptions/overview', () => {
    it("renvoie des nombres (et non des chaînes) pour l'admin", async () => {
        mockOverview();
        const res = await request(app).get('/api/admin/subscriptions/overview').set(auth('admin'));
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            payingActive: 12, expiring7: 3, expiring30: 5, expired: 2, pendingPayment: 4,
            failedPayments30d: 1, revenueThisMonth: 45000, revenueLastMonth: 30000,
        });
        expect(res.body.followUp).toEqual([
            expect.objectContaining({ id: 7, userName: 'Awa K.', planName: 'Pro', expired: true }),
            expect.objectContaining({ id: 9, userName: 'Koffi M.', planName: 'Enterprise', expired: false }),
        ]);
    });

    it('la direction y a accès (lecture seule)', async () => {
        mockOverview();
        const res = await request(app).get('/api/admin/subscriptions/overview').set(auth('direction'));
        expect(res.status).toBe(200);
        expect(sqls().some(s => /UPDATE |DELETE FROM|INSERT INTO (?!audit_logs)/.test(s))).toBe(false);
    });

    it('un autre rôle est refusé et aucune requête SQL métier n\'est lancée', async () => {
        const res = await request(app).get('/api/admin/subscriptions/overview').set(auth('gestionnaire'));
        expect(res.status).toBe(403);
        expect(sqls().some(s => /FROM subscriptions/.test(s))).toBe(false);
    });

    it('sans jeton : refusé', async () => {
        const res = await request(app).get('/api/admin/subscriptions/overview');
        expect(res.status).toBe(401);
    });

    it('exclut les comptes de l\'équipe et ne compte que les plans payants', async () => {
        mockOverview();
        await request(app).get('/api/admin/subscriptions/overview').set(auth('admin'));
        const counts = sqls().find(s => /AS paying_active/.test(s))!;
        expect(counts).toMatch(/u\.role NOT IN \('admin', 'direction'\)/);
        expect(counts).toMatch(/p\.price > 0/);
        // le revenu ne compte que les paiements approuvés (comme la page Revenus)
        expect(sqls().find(s => /AS this_month/.test(s))).toMatch(/status = 'approved'/);
    });

    it('base vide : zéros (aucun abonnement), pas d\'erreur', async () => {
        q.mockResolvedValue({ rows: [] });
        const res = await request(app).get('/api/admin/subscriptions/overview').set(auth('admin'));
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ payingActive: 0, expired: 0, pendingPayment: 0, revenueThisMonth: 0, followUp: [] });
    });

    it('panne de base : 500 explicite, jamais un faux « tout à zéro »', async () => {
        q.mockRejectedValue(new Error('db down'));
        const res = await request(app).get('/api/admin/subscriptions/overview').set(auth('admin'));
        expect(res.status).toBe(500);
        expect(res.body.message).toMatch(/synthèse/i);
    });
});
