/**
 * Panel admin — rôle « direction » (T-131).
 * La direction consulte et gère les abonnements ; tout le reste reste réservé à l'admin.
 */
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';

jest.mock('../../db/database', () => ({
    __esModule: true,
    default: { query: jest.fn(), connect: jest.fn() },
}));
jest.mock('../../services/AuditService', () => ({ AuditService: { log: jest.fn() } }));
jest.mock('../../services/AuthService', () => ({ authService: { forgotPassword: jest.fn() } }));
jest.mock('../../middleware/maintenanceMiddleware', () => ({
    invalidateMaintenanceCache: jest.fn(),
    ensureEmergencyToken: jest.fn(),
}));

import db from '../../db/database';
import { protect } from '../../middleware/authMiddleware';
import adminRouter, { acceptAdminInvite } from '../../routes/adminRoutes';

const app = express();
app.use(express.json());
app.use('/api/admin', protect, adminRouter);
app.post('/api/admin-invite/accept', acceptAdminInvite);

const JWT_SECRET = process.env.JWT_SECRET!;
const token = (role: string, id = 2) =>
    jwt.sign({ id, role, email: `${role}@test.dev` }, JWT_SECRET, { expiresIn: '1h' });
const auth = (role: string) => ({ Authorization: `Bearer ${token(role)}` });

const q = db.query as jest.Mock;
const sqls = () => q.mock.calls.map(c => String(c[0]));
const wrote = () => sqls().some(s => /UPDATE |DELETE FROM|INSERT INTO (?!audit_logs)/.test(s));
const deniedLogged = () => q.mock.calls.some(c => String(c[0]).includes('INSERT INTO audit_logs') && c[1][2] === 'ADMIN_ACCESS_DENIED');

describe('rôle direction — zones réservées à l\'admin', () => {
    beforeEach(() => { q.mockReset(); q.mockResolvedValue({ rows: [] }); });

    const forbidden: Array<[string, string, string, any]> = [
        ['post', '/api/admin/users/5/action', 'action sur un compte', { action: 'suspend' }],
        ['put', '/api/admin/settings', 'configuration', { settings: { a: 1 } }],
        ['get', '/api/admin/settings', 'lecture configuration', null],
        ['post', '/api/admin/invite', 'invitation', { email: 'x@y.com', role: 'admin' }],
        ['get', '/api/admin/invites', 'liste des invitations', null],
        ['delete', '/api/admin/invites/3', 'révocation', null],
        ['put', '/api/admin/maintenance/toggle', 'maintenance', { enabled: true }],
        ['delete', '/api/admin/maintenance/schedule', 'annulation maintenance', null],
        ['get', '/api/admin/maintenance/status', 'statut maintenance', null],
    ];

    it.each(forbidden)('%s %s (%s) → 403, aucune écriture, tentative tracée', async (method, url, _label, body) => {
        let req = (request(app) as any)[method](url).set(auth('direction'));
        if (body) req = req.send(body);
        const res = await req;
        expect(res.status).toBe(403);
        expect(wrote()).toBe(false);
        expect(deniedLogged()).toBe(true);
    });
});

describe('rôle direction — ce qu\'il peut faire', () => {
    beforeEach(() => { q.mockReset(); q.mockResolvedValue({ rows: [] }); });

    it('consulte les statistiques', async () => {
        q.mockResolvedValue({ rows: [{ count: '3', total: '0', cnt: '0' }] });
        const res = await request(app).get('/api/admin/stats').set(auth('direction'));
        expect(res.status).toBe(200);
    });

    it('annule un abonnement, avec trace au nom de la direction', async () => {
        q.mockResolvedValueOnce({ rows: [{ id: 3, user_id: 5, plan_id: 2, status: 'active', end_date: null }] });
        const res = await request(app).post('/api/admin/subscriptions/3/cancel').set(auth('direction'));
        expect(res.status).toBe(200);
        const ins = q.mock.calls.find(c => String(c[0]).includes('INSERT INTO audit_logs'))!;
        expect(ins[1][2]).toBe('ADMIN_SUBSCRIPTION_CANCELLED');
        expect(JSON.parse(ins[1][5]).actorRole).toBe('direction');
    });

    it('attribue un abonnement', async () => {
        const client = { query: jest.fn().mockResolvedValue({ rows: [] }), release: jest.fn() };
        (db.connect as jest.Mock).mockResolvedValue(client);
        q.mockResolvedValueOnce({ rows: [{ id: 1, display_name: 'Pro', price: 5000, duration_months: 1 }] }) // plan
         .mockResolvedValueOnce({ rows: [{ id: 5, nom: 'Bob', email: 'b@x.com', current_plan_id: null }] })  // user
         .mockResolvedValueOnce({ rows: [] });                                                                  // abonnement précédent
        const res = await request(app).post('/api/admin/subscriptions/assign').set(auth('direction')).send({ userId: 5, planId: 1 });
        expect(res.status).toBe(200);
        expect(client.query).toHaveBeenCalledWith('COMMIT');
    });
});

describe('rôles non autorisés', () => {
    beforeEach(() => { q.mockReset(); q.mockResolvedValue({ rows: [] }); });

    it.each(['gestionnaire', 'viewer', 'proprietaire', 'locataire', 'superuser'])('%s → 403 même en lecture', async (role) => {
        const res = await request(app).get('/api/admin/stats').set(auth(role));
        expect(res.status).toBe(403);
    });
});

describe('invitations équipe', () => {
    beforeEach(() => { q.mockReset(); q.mockResolvedValue({ rows: [] }); });

    it('admin invite un rôle direction : le rôle est enregistré', async () => {
        const res = await request(app).post('/api/admin/invite').set(auth('admin')).send({ email: 'cto@x.com', role: 'direction' });
        expect(res.status).toBe(200);
        expect(res.body.inviteLink).toContain('/invitation-equipe?code=');
        const ins = q.mock.calls.find(c => String(c[0]).includes('INSERT INTO admin_invitations'))!;
        expect(ins[1][4]).toBe('direction');
    });

    it('rôle d\'invitation inconnu : 400', async () => {
        const res = await request(app).post('/api/admin/invite').set(auth('admin')).send({ email: 'cto@x.com', role: 'superuser' });
        expect(res.status).toBe(400);
    });

    it('acceptation : crée un compte « direction » avec le rôle de l\'invitation', async () => {
        q.mockResolvedValueOnce({ rows: [{ id: 9, role: 'direction', invited_by: 1 }] })              // invitation
         .mockResolvedValueOnce({ rows: [{ id: 20, email: 'cto@x.com', nom: 'CTO', role: 'direction' }] }); // INSERT user
        const res = await request(app).post('/api/admin-invite/accept').send({ code: 'c', email: 'cto@x.com', password: 'Abcdef12', nom: 'CTO' });
        expect(res.status).toBe(200);
        const ins = q.mock.calls.find(c => String(c[0]).includes('INSERT INTO users'))!;
        expect(ins[1][3]).toBe('direction');
    });

    it('acceptation : mot de passe faible refusé, aucun compte créé', async () => {
        q.mockResolvedValueOnce({ rows: [{ id: 9, role: 'admin', invited_by: 1 }] });
        const res = await request(app).post('/api/admin-invite/accept').send({ code: 'c', email: 'a@x.com', password: 'abc' });
        expect(res.status).toBe(400);
        expect(sqls().some(s => s.includes('INSERT INTO users'))).toBe(false);
    });
});

describe('rôle direction — actions des admins masquées dans le journal', () => {
    beforeEach(() => { q.mockReset(); q.mockResolvedValue({ rows: [{ count: '0' }] }); });
    const hasHide = (sql: string) => sql.includes("role = 'admin'");
    const auditSqls = () => sqls().filter(s => s.includes('FROM audit_logs'));

    it('historique : la direction reçoit une requête qui exclut les acteurs admin (liste, total, filtres)', async () => {
        const res = await request(app).get('/api/admin/audit-logs?search=x&action=LOGIN').set(auth('direction'));
        expect(res.status).toBe(200);
        const list = auditSqls();
        expect(list.length).toBeGreaterThanOrEqual(4); // total, liste, actions, modules
        list.forEach(s => expect(hasHide(s)).toBe(true));
    });

    it('historique : l\'admin voit tout (aucun filtre)', async () => {
        const res = await request(app).get('/api/admin/audit-logs').set(auth('admin'));
        expect(res.status).toBe(200);
        auditSqls().forEach(s => expect(hasHide(s)).toBe(false));
    });

    it('historique : le total est calculé par une vraie requête COUNT (paramètres alignés)', async () => {
        await request(app).get('/api/admin/audit-logs?search=x&action=LOGIN&module=admin').set(auth('direction'));
        const count = q.mock.calls.find(c => String(c[0]).trim().startsWith('SELECT COUNT(*) FROM audit_logs'))!;
        expect(count[1]).toEqual(['%x%', 'LOGIN', 'admin']);
    });

    it('fil d\'activité de l\'accueil : filtré pour la direction, complet pour l\'admin', async () => {
        await request(app).get('/api/admin/stats/activity').set(auth('direction'));
        expect(auditSqls().every(hasHide)).toBe(true);
        q.mockClear();
        await request(app).get('/api/admin/stats/activity').set(auth('admin'));
        expect(auditSqls().some(hasHide)).toBe(false);
    });

    it('fiche d\'un compte admin : la direction ne reçoit aucune activité', async () => {
        q.mockReset();
        q.mockResolvedValueOnce({ rows: [{ id: 11, nom: 'Super', role: 'admin' }] }); // utilisateur
        const res = await request(app).get('/api/admin/users/11').set(auth('direction'));
        expect(res.status).toBe(200);
        expect(res.body.recentActivity).toEqual([]);
        expect(auditSqls()).toHaveLength(0); // la requête d'activité n'est même pas lancée
    });
});
