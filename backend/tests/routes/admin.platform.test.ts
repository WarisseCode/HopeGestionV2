/**
 * Panel admin — T-134 : finances réelles, réglages en liste blanche, abonnements interdits
 * aux comptes de l'équipe, comptes admin masqués à la direction.
 */
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';

jest.mock('../../db/database', () => ({ __esModule: true, default: { query: jest.fn(), connect: jest.fn() } }));
jest.mock('../../services/AuditService', () => ({ AuditService: { log: jest.fn() } }));
jest.mock('../../services/AuthService', () => ({ authService: { forgotPassword: jest.fn() } }));
jest.mock('../../middleware/maintenanceMiddleware', () => ({ invalidateMaintenanceCache: jest.fn(), ensureEmergencyToken: jest.fn() }));
jest.mock('../../utils/platformSettings', () => ({
    ...jest.requireActual('../../utils/platformSettings'),
    invalidatePlatformSettings: jest.fn(),
    isRegistrationOpen: jest.fn().mockResolvedValue(true),
    isEmailVerificationRequired: jest.fn().mockResolvedValue(true),
}));

import db from '../../db/database';
import { invalidatePlatformSettings } from '../../utils/platformSettings';
import { protect } from '../../middleware/authMiddleware';
import adminRouter from '../../routes/adminRoutes';

const app = express();
app.use(express.json());
app.use('/api/admin', protect, adminRouter);

const token = (role: string) => jwt.sign({ id: 2, role, email: `${role}@test.dev` }, process.env.JWT_SECRET!, { expiresIn: '1h' });
const auth = (role: string) => ({ Authorization: `Bearer ${token(role)}` });
const q = db.query as jest.Mock;
const sqls = () => q.mock.calls.map(c => String(c[0]));
const wrote = () => sqls().some(s => /UPDATE |DELETE FROM|INSERT INTO (?!audit_logs)/.test(s));

beforeEach(() => { q.mockReset(); q.mockResolvedValue({ rows: [] }); (db.connect as jest.Mock).mockReset(); jest.clearAllMocks(); });

describe('finances', () => {
    it('revenus = paiements d\'abonnement approuvés, volume = loyers ; plus de colonne inexistante', async () => {
        q.mockImplementation(async (sql: string) => {
            if (/FROM subscription_payments\s+WHERE status = 'approved' AND COALESCE/.test(sql)) return { rows: [] };
            if (/SELECT COALESCE\(SUM\(amount\)/.test(sql)) return { rows: [{ total: '15000' }] };
            if (/SELECT COALESCE\(SUM\(montant\)/.test(sql)) return { rows: [{ total: '900000' }] };
            if (/FROM subscription_payments sp/.test(sql)) return { rows: [{ id: 1, amount: '5000', paid_at: new Date(), status: 'approved', user_name: 'Bob', plan_name: 'Pro' }] };
            return { rows: [] };
        });
        const res = await request(app).get('/api/admin/finances').set(auth('direction'));
        expect(res.status).toBe(200);
        expect(res.body.revenue).toEqual({ total: 15000, volume: 900000 });
        expect(res.body.history).toHaveLength(12);
        expect(res.body.transactions[0]).toMatchObject({ type: 'Abonnement Pro', user: 'Bob', amount: 5000, status: 'success' });
        expect(sqls().some(s => /\bp\.status\b/.test(s))).toBe(false);
    });

    it('une panne de base renvoie 500 (et non de faux zéros)', async () => {
        q.mockRejectedValue(new Error('boom'));
        const res = await request(app).get('/api/admin/finances').set(auth('admin'));
        expect(res.status).toBe(500);
    });
});

describe('réglages de plateforme', () => {
    it('GET : seuls les réglages qui fonctionnent sont exposés', async () => {
        const res = await request(app).get('/api/admin/settings').set(auth('admin'));
        expect(res.status).toBe(200);
        expect(Object.keys(res.body.platform).sort()).toEqual(['allowRegistration', 'requireEmailVerification']);
    });

    it('GET : table absente → valeurs par défaut ; vraie panne → 500, jamais de faux réglages (T-142)', async () => {
        q.mockRejectedValueOnce(Object.assign(new Error('no table'), { code: '42P01' }));
        expect((await request(app).get('/api/admin/settings').set(auth('admin'))).body.platform.allowRegistration).toBe(true);
        q.mockRejectedValueOnce(new Error('db down'));
        expect((await request(app).get('/api/admin/settings').set(auth('admin'))).status).toBe(500);
    });

    it('PUT : liste blanche, clés inconnues ignorées, cache invalidé', async () => {
        const res = await request(app).put('/api/admin/settings').set(auth('admin')).send({
            settings: { allow_registration: 'false', max_properties_per_user: '99', default_user_role: 'admin' },
        });
        expect(res.status).toBe(200);
        const written = q.mock.calls.filter(c => /INSERT INTO admin_settings/.test(String(c[0]))).map(c => c[1][0]);
        expect(written).toEqual(['allow_registration']);
        expect(invalidatePlatformSettings).toHaveBeenCalled();
    });

    it('PUT : valeur booléenne invalide → 400, rien d\'écrit', async () => {
        const res = await request(app).put('/api/admin/settings').set(auth('admin')).send({ settings: { allow_registration: 'peut-etre' } });
        expect(res.status).toBe(400);
        expect(wrote()).toBe(false);
    });

    it.each([['agent_ia_messages_jour', '0'], ['agent_ia_messages_jour', '2.5'], ['agent_ia_jetons_mois', 'abc'], ['agent_ia_actif', 'oui']])(
        'PUT : réglage de l\'assistant IA hors bornes (%s = %s) → 400, rien d\'écrit', async (cle, valeur) => {
            const res = await request(app).put('/api/admin/settings').set(auth('admin')).send({ settings: { [cle]: valeur } });
            expect(res.status).toBe(400);
            expect(wrote()).toBe(false);
        });

    it('GET /agent : réservé à l\'administrateur', async () => {
        expect((await request(app).get('/api/admin/agent').set(auth('direction'))).status).toBe(403);
    });

    it('PUT : uniquement des clés inconnues → 400', async () => {
        const res = await request(app).put('/api/admin/settings').set(auth('admin')).send({ settings: { max_properties_per_user: '5' } });
        expect(res.status).toBe(400);
        expect(wrote()).toBe(false);
    });
});

describe('abonnement d\'un compte de l\'équipe', () => {
    it.each([['admin', 'admin'], ['admin', 'direction'], ['direction', 'admin'], ['direction', 'direction']])(
        '%s attribue un plan à un compte %s → 400, aucune écriture', async (caller, target) => {
            q.mockResolvedValueOnce({ rows: [{ id: 1, display_name: 'Pro', price: 5000, duration_months: 1 }] })
             .mockResolvedValueOnce({ rows: [{ id: 5, nom: 'X', email: 'x@y.com', role: target }] });
            const res = await request(app).post('/api/admin/subscriptions/assign').set(auth(caller)).send({ userId: 5, planId: 1 });
            expect(res.status).toBe(400);
            expect(db.connect).not.toHaveBeenCalled();
            expect(wrote()).toBe(false);
        });

    it('annuler l\'abonnement d\'un compte admin → 400', async () => {
        q.mockResolvedValueOnce({ rows: [{ id: 3, user_id: 11, plan_id: 1, status: 'active' }] })
         .mockResolvedValueOnce({ rows: [{ role: 'admin' }] });
        const res = await request(app).post('/api/admin/subscriptions/3/cancel').set(auth('direction'));
        expect(res.status).toBe(400);
        expect(wrote()).toBe(false);
    });
});

describe('comptes admin masqués à la direction', () => {
    it('liste : filtre role <> admin pour la direction, pas pour l\'admin', async () => {
        await request(app).get('/api/admin/users').set(auth('direction'));
        expect(sqls().some(s => /role <> 'admin'/.test(s))).toBe(true);
        q.mockClear();
        await request(app).get('/api/admin/users').set(auth('admin'));
        expect(sqls().some(s => /role <> 'admin'/.test(s))).toBe(false);
    });

    it('fiche d\'un admin : 404 pour la direction, 200 pour l\'admin', async () => {
        q.mockResolvedValueOnce({ rows: [{ id: 11, nom: 'Super', role: 'admin' }] });
        expect((await request(app).get('/api/admin/users/11').set(auth('direction'))).status).toBe(404);
        q.mockReset(); q.mockResolvedValue({ rows: [] });
        q.mockResolvedValueOnce({ rows: [{ id: 11, nom: 'Super', role: 'admin' }] });
        expect((await request(app).get('/api/admin/users/11').set(auth('admin'))).status).toBe(200);
    });

    it('fiche d\'un compte ordinaire : visible pour la direction', async () => {
        q.mockResolvedValueOnce({ rows: [{ id: 5, nom: 'Bob', role: 'gestionnaire' }] });
        expect((await request(app).get('/api/admin/users/5').set(auth('direction'))).status).toBe(200);
    });
});

describe('agences (T-142)', () => {
    it('statut selon les gestionnaires, sans note inventée', async () => {
        const row = { id: 1, agency_name: 'A', property_count: '2', lot_count: '3', client_count: '1', total_revenue: '5000' };
        q.mockResolvedValueOnce({ rows: [{ ...row, any_active: true }, { ...row, any_active: false }, { ...row, any_active: null }] });
        const res = await request(app).get('/api/admin/agencies').set(auth('admin'));
        expect(res.body.agencies.map((a: any) => a.status)).toEqual(['active', 'inactive', 'unassigned']);
        expect(res.body.agencies[0]).toMatchObject({ propertyCount: 2, lotCount: 3, clientCount: 1, totalRevenue: 5000 });
        expect(res.body.agencies[0]).not.toHaveProperty('rating');
    });
});

describe('listes longues et pannes (T-143)', () => {
    it('comptes : renvoie le nombre réel de résultats, avec les mêmes filtres que la liste', async () => {
        q.mockResolvedValueOnce({ rows: [{ id: 1 }] })
            .mockResolvedValueOnce({ rows: [{ count: '4321' }] })
            .mockResolvedValueOnce({ rows: [{ count: '5000' }] });
        const res = await request(app).get('/api/admin/users?search=awa').set(auth('direction'));
        expect(res.body).toMatchObject({ matching: 4321, total: 5000 });
        const [list, count] = q.mock.calls.slice(-3);
        expect(String(count![0])).toContain("role <> 'admin'");
        expect(count![1]).toEqual(list![1]);
    });

    it('abonnements en panne : 500, pas une liste vide', async () => {
        q.mockRejectedValueOnce(new Error('db down'));
        expect((await request(app).get('/api/admin/subscriptions').set(auth('admin'))).status).toBe(500);
    });
});
