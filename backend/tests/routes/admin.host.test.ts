/**
 * Sous-domaine admin (T-133) : avec ADMIN_HOST défini, le panel et la connexion de l'équipe
 * n'existent que sur ce domaine ; sans ADMIN_HOST, rien ne change.
 */
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';
import cookieParser from 'cookie-parser';

jest.mock('../../db/database', () => ({
    __esModule: true,
    default: { query: jest.fn(), connect: jest.fn() },
}));
jest.mock('../../services/AuditService', () => ({ AuditService: { log: jest.fn().mockResolvedValue(undefined) } }));
jest.mock('../../services/EmailService', () => ({
    __esModule: true,
    default: { sendEmail: jest.fn(), sendVerificationEmail: jest.fn(), sendPasswordResetEmail: jest.fn() },
}));
jest.mock('../../middleware/maintenanceMiddleware', () => ({
    invalidateMaintenanceCache: jest.fn(),
    ensureEmergencyToken: jest.fn(),
}));
jest.mock('bcrypt', () => ({
    ...jest.requireActual('bcrypt'),
    compare: jest.fn().mockResolvedValue(true),
    hash: jest.fn().mockResolvedValue('$2b$10$hashed'),
}));

import pool from '../../db/database';
import { protect } from '../../middleware/authMiddleware';
import adminRouter, { checkAdminInvite } from '../../routes/adminRoutes';
import authRouter from '../../routes/authRoutes';
import { adminHostOnly, hostLoginRefusal } from '../../utils/adminHost';

// Même montage que index.ts
const app = express();
app.use(express.json());
app.use(cookieParser());
app.use('/api/admin', adminHostOnly, protect, adminRouter);
app.get('/api/admin-invite/check', adminHostOnly, checkAdminInvite);
app.use('/api/auth', authRouter);

const q = pool.query as jest.Mock;
const JWT_SECRET = process.env.JWT_SECRET!;
const adminToken = jwt.sign({ id: 1, role: 'admin', email: 'a@x.com' }, JWT_SECRET, { expiresIn: '1h' });
const ADMIN = 'admin.hopegestion.com';
const PUBLIC = 'hopegestion.com';

const userRow = (role: string) => ({ id: 42, password_hash: 'h', role, user_type: role, statut: 'actif', is_verified: true });
const login = (host: string) => request(app).post('/api/auth/login').set('Host', host).send({ email: 'a@x.com', password: 'Test1234!' });

describe('ADMIN_HOST défini', () => {
    beforeAll(() => { process.env.ADMIN_HOST = ADMIN; });
    afterAll(() => { delete process.env.ADMIN_HOST; });
    beforeEach(() => { q.mockReset(); q.mockResolvedValue({ rows: [{ count: '0', total: '0', cnt: '0' }] }); });

    it('API du panel : introuvable (404) sur le site public, même avec un jeton admin valide', async () => {
        const res = await request(app).get('/api/admin/stats').set('Host', PUBLIC).set('Authorization', `Bearer ${adminToken}`);
        expect(res.status).toBe(404);
        expect(res.body.error).toBe('Route not found');
    });

    it('API du panel : accessible sur le sous-domaine admin', async () => {
        const res = await request(app).get('/api/admin/stats').set('Host', ADMIN).set('Authorization', `Bearer ${adminToken}`);
        expect(res.status).toBe(200);
    });

    it('le port dans Host et la casse ne changent rien', async () => {
        const res = await request(app).get('/api/admin/stats').set('Host', 'ADMIN.HopeGestion.com:443').set('Authorization', `Bearer ${adminToken}`);
        expect(res.status).toBe(200);
    });

    it('un X-Forwarded-Host forgé ne donne pas accès au panel depuis le site public', async () => {
        const res = await request(app).get('/api/admin/stats').set('Host', PUBLIC)
            .set('X-Forwarded-Host', ADMIN).set('Authorization', `Bearer ${adminToken}`);
        expect(res.status).toBe(404);
    });

    it('invitation équipe : introuvable sur le site public', async () => {
        const res = await request(app).get('/api/admin-invite/check?code=abc').set('Host', PUBLIC);
        expect(res.status).toBe(404);
    });

    it("connexion d'un admin sur le site public : refusée (403), ni cookie ni jeton", async () => {
        q.mockResolvedValueOnce({ rows: [userRow('admin')] }).mockResolvedValue({ rows: [] });
        const res = await login(PUBLIC);
        expect(res.status).toBe(403);
        expect(res.body.message).toContain(`https://${ADMIN}`);
        expect(res.body.token).toBeUndefined();
        expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('connexion de la direction sur le site public : refusée aussi', async () => {
        q.mockResolvedValueOnce({ rows: [userRow('direction')] }).mockResolvedValue({ rows: [] });
        expect((await login(PUBLIC)).status).toBe(403);
    });

    it("connexion d'un admin sur le sous-domaine : acceptée", async () => {
        q.mockResolvedValueOnce({ rows: [userRow('admin')] }).mockResolvedValue({ rows: [] });
        const res = await login(ADMIN);
        expect(res.status).toBe(200);
        expect(res.body.token).toBeDefined();
    });

    it("connexion d'un utilisateur ordinaire sur le sous-domaine admin : refusée", async () => {
        q.mockResolvedValueOnce({ rows: [userRow('gestionnaire')] }).mockResolvedValue({ rows: [] });
        const res = await login(ADMIN);
        expect(res.status).toBe(403);
        expect(res.headers['set-cookie']).toBeUndefined();
    });

    it("connexion d'un utilisateur ordinaire sur le site public : inchangée", async () => {
        q.mockResolvedValueOnce({ rows: [userRow('gestionnaire')] }).mockResolvedValue({ rows: [] });
        expect((await login(PUBLIC)).status).toBe(200);
    });
});

describe('ADMIN_HOST absent : comportement historique', () => {
    beforeEach(() => { delete process.env.ADMIN_HOST; q.mockReset(); q.mockResolvedValue({ rows: [{ count: '0', total: '0', cnt: '0' }] }); });

    it('le panel répond sur le domaine public', async () => {
        const res = await request(app).get('/api/admin/stats').set('Host', PUBLIC).set('Authorization', `Bearer ${adminToken}`);
        expect(res.status).toBe(200);
    });

    it("un admin se connecte toujours sur le domaine public", async () => {
        q.mockResolvedValueOnce({ rows: [userRow('admin')] }).mockResolvedValue({ rows: [] });
        expect((await login(PUBLIC)).status).toBe(200);
    });

    it('hostLoginRefusal ne refuse jamais', () => {
        expect(hostLoginRefusal({ headers: { host: PUBLIC } }, 'admin')).toBeNull();
        expect(hostLoginRefusal({ headers: { host: ADMIN } }, 'gestionnaire')).toBeNull();
    });
});
