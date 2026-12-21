/**
 * Réglages de plateforme appliqués à l'inscription (panel admin > Configuration) :
 *  - « Autoriser l'inscription » : fermé → refus, sauf code d'invitation valide ; Google aussi ;
 *  - « Vérification email obligatoire » : désactivée → compte créé déjà vérifié, sans email ;
 *    la connexion n'exige plus la vérification.
 * Avant, ces deux réglages étaient enregistrés mais jamais lus.
 */
import request from 'supertest';
import express from 'express';

jest.mock('../../utils/platformSettings', () => ({
    isRegistrationOpen: jest.fn(),
    isEmailVerificationRequired: jest.fn(),
    invalidatePlatformSettings: jest.fn(),
}));
jest.mock('../../db/database', () => ({ __esModule: true, default: { query: jest.fn(), connect: jest.fn() } }));
jest.mock('../../services/AuditService', () => ({ AuditService: { log: jest.fn().mockResolvedValue(undefined) } }));
jest.mock('../../services/EmailService', () => ({ __esModule: true, default: { sendEmail: jest.fn().mockResolvedValue(undefined) } }));
jest.mock('bcrypt', () => ({
    ...jest.requireActual('bcrypt'),
    hash: jest.fn().mockResolvedValue('$2b$10$hashed'),
    compare: jest.fn().mockResolvedValue(true),
}));

import pool from '../../db/database';
import EmailService from '../../services/EmailService';
import { isRegistrationOpen, isEmailVerificationRequired } from '../../utils/platformSettings';
import authRouter from '../../routes/authRoutes';

const app = express();
app.use(express.json());
app.use('/api/auth', authRouter);

const q = pool.query as jest.Mock;
const open = isRegistrationOpen as jest.Mock;
const verif = isEmailVerificationRequired as jest.Mock;
const body = { nom: 'Dupont', prenoms: 'Jean', email: 'jean@test.com', telephone: '+22901020304', password: 'MotDePasse1!', userType: 'locataire' };
const inserts = () => q.mock.calls.filter(([sql]) => /INSERT INTO users/i.test(sql));

beforeEach(() => {
    jest.clearAllMocks();
    q.mockReset();
    open.mockResolvedValue(true);
    verif.mockResolvedValue(true);
});

describe('inscription fermée', () => {
    beforeEach(() => open.mockResolvedValue(false));

    it('refuse en 403 sans rien écrire', async () => {
        const res = await request(app).post('/api/auth/register').send(body);
        expect(res.status).toBe(403);
        expect(res.body.message).toMatch(/fermées/);
        expect(inserts()).toHaveLength(0);
    });

    it('un code d\'invitation inventé ne contourne pas la fermeture', async () => {
        q.mockResolvedValue({ rows: [] }); // ni locataire ni gestionnaire avec ce code
        const res = await request(app).post('/api/auth/register').send({ ...body, invitationCode: 'FAUX' });
        expect(res.status).toBe(403);
        expect(inserts()).toHaveLength(0);
    });

    it('un code d\'invitation valide permet encore de s\'inscrire', async () => {
        q.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] }) // code locataire valide
         .mockResolvedValueOnce({ rows: [{ id: 50 }] });       // INSERT users
        const res = await request(app).post('/api/auth/register').send({ ...body, invitationCode: 'LOC-ABC123' });
        expect(res.status).toBe(201);
        expect(inserts()).toHaveLength(1);
    });
});

describe('vérification email', () => {
    it('requise (défaut) : compte non vérifié avec code, email envoyé', async () => {
        q.mockResolvedValueOnce({ rows: [{ id: 51 }] });
        const res = await request(app).post('/api/auth/register').send(body);
        expect(res.status).toBe(201);
        expect(res.body.requiresVerification).toBe(true);
        const p = inserts()[0][1];
        expect(p[8]).toBe(false);          // is_verified
        expect(p[6]).toMatch(/^\d{6}$/);   // code OTP
        expect(EmailService.sendEmail).toHaveBeenCalled();
    });

    it('désactivée : compte créé vérifié, sans code ni email', async () => {
        verif.mockResolvedValue(false);
        q.mockResolvedValueOnce({ rows: [{ id: 52 }] });
        const res = await request(app).post('/api/auth/register').send(body);
        expect(res.status).toBe(201);
        expect(res.body.requiresVerification).toBe(false);
        const p = inserts()[0][1];
        expect(p[8]).toBe(true);
        expect(p[6]).toBeNull();
        expect(p[7]).toBeNull();
        expect(EmailService.sendEmail).not.toHaveBeenCalled();
    });

    const loginRow = { rows: [{ id: 9, password_hash: 'h', role: 'gestionnaire', user_type: 'gestionnaire', statut: 'actif', is_verified: false }] };

    it('compte non vérifié : connexion refusée tant que la vérification est requise', async () => {
        q.mockResolvedValueOnce(loginRow);
        const res = await request(app).post('/api/auth/login').send({ email: 'a@b.com', password: 'x' });
        expect(res.status).toBe(403);
    });

    it('compte non vérifié : la connexion n\'exige plus la vérification une fois désactivée', async () => {
        verif.mockResolvedValue(false);
        q.mockResolvedValueOnce(loginRow);
        const res = await request(app).post('/api/auth/login').send({ email: 'a@b.com', password: 'x' });
        expect(res.status).not.toBe(403);
    });
});
