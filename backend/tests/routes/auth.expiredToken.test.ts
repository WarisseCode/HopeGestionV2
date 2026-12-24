/**
 * Jeton expiré → 401 (T-149).
 * C'est le code qui déclenche le renouvellement automatique de la session (web et mobile).
 * Ces deux fichiers de routes ont leur propre vérification du jeton : elle répondait 403, et un
 * utilisateur de retour après 15 minutes était renvoyé à l'accueil malgré une session de 7 jours.
 */
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-key-minimum-32-characters-long';

import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';

jest.mock('../../db/database', () => ({
    __esModule: true,
    default: { query: jest.fn().mockResolvedValue({ rows: [] }), connect: jest.fn() },
}));

jest.mock('../../services/AuditService', () => ({ AuditService: { log: jest.fn() } }));

import authRoutes from '../../routes/authRoutes';
import permissionRoutes from '../../routes/permissionRoutes';
import { JWT_SECRET } from '../../config/config';

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);
app.use('/api/permissions', permissionRoutes);

const jeton = (exp: number, secret = JWT_SECRET) =>
    jwt.sign({ id: 1, role: 'gestionnaire', exp }, secret);
const HIER = Math.floor(Date.now() / 1000) - 86400;
const DEMAIN = Math.floor(Date.now() / 1000) + 86400;

describe.each(['/api/auth/profile', '/api/permissions/matrix'])('%s', (route) => {
    const appeler = (token: string) => request(app).get(route).set('Authorization', `Bearer ${token}`);

    it('401 pour un jeton expiré', async () => {
        expect((await appeler(jeton(HIER))).status).toBe(401);
    });

    it('403 pour un jeton falsifié, même expiré', async () => {
        const autre = 'une-autre-cle-secrete-de-plus-de-32-caracteres';
        expect((await appeler(jeton(DEMAIN, autre))).status).toBe(403);
        expect((await appeler(jeton(HIER, autre))).status).toBe(403);
    });

    it('401 sans jeton', async () => {
        expect((await request(app).get(route)).status).toBe(401);
    });
});
