/** Fiche publique d'un bien et lien partagé /api/public/bien/:id (T-154). */
import request from 'supertest';
import express from 'express';

jest.mock('../../db/database', () => ({ __esModule: true, default: { query: jest.fn(), connect: jest.fn() } }));
jest.mock('../../middleware/maintenanceMiddleware', () => ({
    getMaintenanceStatus: (_q: any, s: any) => s.json({}), emergencyDisableMaintenance: (_q: any, s: any) => s.json({}),
}));

import pool from '../../db/database';
import publicRouter from '../../routes/publicRoutes';

const app = express();
app.use('/api/public', publicRouter);

const LOT = {
    id: 7, ref_lot: 'A1', type: 'Appartement', description: 'Bel appartement lumineux', surface: '80.00', loyer_mensuel: '155000.00',
    nb_pieces: 3, caution: '310000.00', avance: 2, date_disponibilite: '2030-01-15', statut: 'libre', photos: ['/uploads/properties/a.jpg'],
    est_immeuble_entier: false, quartier: 'Akpakpa', ville: 'Cotonou', immeuble_nom: 'Résidence',
};
let rows: any[];
const release = jest.fn();
const ancien = process.env.FRONTEND_URL;
beforeEach(() => {
    process.env.FRONTEND_URL = 'https://site.test/';
    rows = [LOT];
    release.mockClear();
    (pool.connect as jest.Mock).mockResolvedValue({ release, query: jest.fn(async (sql: string) => ({ rows: /FROM lots l/.test(sql) ? rows : [] })) });
});
afterAll(() => { if (ancien === undefined) delete process.env.FRONTEND_URL; else process.env.FRONTEND_URL = ancien; });

const partage = (id = '7', ua = 'WhatsApp/2.23') => request(app).get(`/api/public/bien/${id}`).set('User-Agent', ua);

it('fiche : caution, avance et date de disponibilité', async () => {
    const { body } = await request(app).get('/api/public/lots/7');
    expect(body).toMatchObject({ titre: 'Appartement à Akpakpa', caution: 310000, avance: 2, disponibleLe: '2030-01-15', statut: 'libre' });
});

it("caution à 0 : non renseignée ; avance par défaut d'un immeuble entier : non annoncée", async () => {
    rows = [{ ...LOT, caution: '0.00', avance: 1, est_immeuble_entier: true, immeuble_nom: 'Siège', building_type: 'Immeuble', building_photos: ['/x.jpg'], photos_publiques: [] }];
    const { body } = await request(app).get('/api/public/lots/7');
    expect(body).toMatchObject({ titre: 'Siège', type: 'Immeuble', isBuilding: true, caution: null, avance: null, photos: [] });
});

it('WhatsApp reçoit titre, prix et photo en adresse complète, sans redirection', async () => {
    const res = await partage();
    expect(res.status).toBe(200);
    expect(res.text).toContain('<meta property="og:title" content="Appartement à Akpakpa – 155 000 FCFA/mois">');
    expect(res.text).toContain('<meta property="og:image" content="https://site.test/uploads/properties/a.jpg">');
    expect(res.text).not.toContain('http-equiv="refresh"');
    expect(release).toHaveBeenCalledTimes(1);
});

it('un visiteur est envoyé sur la page du bien', async () => {
    expect((await partage('7', 'Mozilla/5.0 (iPhone)')).text)
        .toContain('<meta http-equiv="refresh" content="0;url=https://site.test/biens-disponibles/7">');
});

it('texte du gestionnaire neutralisé', async () => {
    rows = [{ ...LOT, quartier: '"><script>alert(1)</script>', description: '<img src=x onerror=alert(1)>' }];
    const { text } = await partage();
    expect(text).not.toMatch(/<script|<img/);
});

it('bien loué, sans photo ou panne : aperçu général, jamais une erreur', async () => {
    rows = [];
    expect((await partage()).text).toContain('Biens à louer sur HopeGestion');
    (pool.connect as jest.Mock).mockRejectedValue(new Error('db'));
    const res = await partage('7', 'Mozilla/5.0');
    expect(res.status).toBe(200);
    expect(res.text).toContain('/biens-disponibles/7');
});

it('identifiant piégé : retour à la liste', async () => {
    const res = await partage('7%22%3E');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('https://site.test/biens-disponibles');
});
