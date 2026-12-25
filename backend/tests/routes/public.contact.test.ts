/** GET /api/public/lots/:id/contact (T-153) : numéro de l'agence, donné au clic seulement. */
import request from 'supertest';
import express from 'express';

jest.mock('../../db/database', () => ({ __esModule: true, default: { query: jest.fn(), connect: jest.fn() } }));
jest.mock('../../middleware/maintenanceMiddleware', () => ({
    getMaintenanceStatus: (_q: any, s: any) => s.json({}), emergencyDisableMaintenance: (_q: any, s: any) => s.json({}),
}));

import pool from '../../db/database';
import publicRouter from '../../routes/publicRoutes';

const app = express();
app.set('trust proxy', 1);
app.use('/api/public', publicRouter);

let bien: any[], comptes: any[];
const query = jest.fn(async (sql: string, _p?: any[]) =>
    /FROM lots l/.test(sql) ? { rows: bien } : /FROM owner_user/.test(sql) ? { rows: comptes } : { rows: [] });
const release = jest.fn();
let ip = 0;
const lire = (id = '7', adresse = `10.2.0.${++ip}`) => request(app).get(`/api/public/lots/${id}/contact`).set('X-Forwarded-For', adresse);

beforeEach(() => {
    jest.clearAllMocks();
    (pool.connect as jest.Mock).mockResolvedValue({ query, release });
    bien = [{ owner_id: 3 }];
    comptes = [{ telephone: '97 00 00 01' }];
});

it("numéro du gestionnaire de l'agence du bien, au format international", async () => {
    const res = await lire();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ telephone: '+2290197000001' });
    const [sql, params] = query.mock.calls.find(([s]) => /FROM owner_user/.test(s))!;
    expect(params).toEqual([3]);
    for (const regle of ['ou.is_active = TRUE', "u.role = 'gestionnaire'", "LOWER(u.statut) = 'actif'"]) expect(sql).toContain(regle);
    expect(release).toHaveBeenCalledTimes(1);
});

it('compte Google sans vrai numéro : on passe au suivant', async () => {
    comptes = [{ telephone: 'google_1234567890' }, { telephone: '+22890123456' }];
    expect((await lire()).body).toEqual({ telephone: '+22890123456' });
});

it('aucun numéro utilisable : null, sans erreur', async () => {
    comptes = [];
    expect((await lire()).body).toEqual({ telephone: null });
});

it('bien occupé, supprimé ou non publié : 404, aucun compte lu', async () => {
    bien = [];
    expect((await lire()).status).toBe(404);
    expect(query.mock.calls.some(([s]) => /FROM owner_user/.test(s))).toBe(false);
    expect(release).toHaveBeenCalledTimes(1);
});

it('identifiant piégé : 400', async () => { expect((await lire('7%20OR%201')).status).toBe(400); });

it('40 numéros par heure et par connexion', async () => {
    for (let i = 0; i < 40; i++) await lire('7', '10.8.8.8');
    expect((await lire('7', '10.8.8.8')).status).toBe(429);
});
