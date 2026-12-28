/** Accord WhatsApp : ce qui vaut accord, ce qui est refusé, et le cloisonnement. */
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';

jest.mock('../../db/database', () => ({ __esModule: true, default: { query: jest.fn(), connect: jest.fn() } }));
// AuditService importe `pool` depuis index.ts, qui démarrerait toute l'application.
jest.mock('../../services/AuditService', () => ({ AuditService: { log: jest.fn() } }));
let ecriture = true;
jest.mock('../../middleware/permissionMiddleware', () => {
    const passe = () => (_q: unknown, _r: unknown, next: () => void) => next();
    const ecrire = () => (_q: unknown, r: any, next: () => void) => (ecriture ? next() : r.status(403).json({}));
    return { __esModule: true, default: { canRead: passe, canWrite: ecrire, canDelete: passe, canValidate: passe } };
});

import pool from '../../db/database';
import locataireRouter from '../../routes/locataireRoutes';
import { etatAccord } from '../../services/AccordWhatsAppService';
import { cache } from '../../utils/cache';

const app = express();
app.use(express.json());
app.use('/api/locataires', locataireRouter);
const jeton = `Bearer ${jwt.sign({ id: 7, role: 'gestionnaire', email: 'a@test.dev' }, process.env.JWT_SECRET!, { expiresIn: '1h' })}`;
const url = '/api/locataires/15/accords-whatsapp';

let requetes: [string, any[]][];
let telephone: string;
beforeEach(() => {
    cache.del('tenant:owners:7'); requetes = []; ecriture = true; telephone = '97 12 34 56';
    let proprietaire = 0; // simule la RLS : le locataire 15 n'existe que chez le propriétaire 4
    const query = async (sql: string, params: any[] = []) => {
        requetes.push([sql, params]);
        if (sql.includes("'app.current_owner_id', $1, true")) proprietaire = Number(params[0]);
        if (sql.includes('FROM owner_user')) return { rows: [{ owner_id: 3 }, { owner_id: 4 }] };
        if (sql.startsWith('SELECT telephone_principal')) return { rows: proprietaire === 4 && params[0] === 15 && params[1] === 4 ? [{ telephone_principal: telephone }] : [] };
        if (sql.includes('DISTINCT ON (t.id)')) return { rows: proprietaire === 4 ? [{ id: 15, telephone_principal: telephone, accord: true, telephone: '+2290197123456' }] : [] };
        return { rows: [] };
    };
    (pool.query as jest.Mock).mockReset().mockImplementation(query);
    (pool.connect as jest.Mock).mockReset().mockResolvedValue({ query, release: jest.fn() });
});
const accord = { accord: true, moyen: 'bail', recueilli_le: '2026-12-01', telephone: '+2290197123456' };
const poster = (corps: object, u = url) => request(app).post(u).set('Authorization', jeton).send(corps);
const insertion = () => requetes.find(([s]) => s.includes('INSERT INTO accords_whatsapp'))?.[1];

it("l'accord vaut pour un numéro, le refus pour la personne", () => {
    const oui = { accord: true, telephone: '+2290197123456' };
    expect(etatAccord(undefined, '97123456')).toBe('aucun');
    expect(etatAccord(oui, '01 97 12 34 56')).toBe('accord'); // même numéro, écrit autrement
    expect(etatAccord(oui, '95000000')).toBe('numero_change');
    expect(etatAccord(oui, null)).toBe('numero_change');
    expect(etatAccord({ accord: false, telephone: null }, '95000000')).toBe('refus');
});
it('enregistre un accord, y compris pour un gestionnaire de plusieurs propriétaires', async () => {
    expect((await poster(accord)).status).toBe(201);
    expect(insertion()).toEqual([15, 7, true, '+2290197123456', 'bail', '2026-12-01']);
});
it.each([
    ['sans moyen', { moyen: undefined }], ['oral', { moyen: 'oral' }], ['date future', { recueilli_le: '2099-01-01' }],
    ['date impossible', { recueilli_le: '2026-02-31' }], ['réponse en texte', { accord: 'true' }], ['sans numéro', { telephone: undefined }],
])('refuse un accord %s', async (_n, change) => {
    expect((await poster({ ...accord, ...change })).status).toBe(400);
    expect(insertion()).toBeUndefined();
});
it("refuse l'accord si le numéro de la fiche a changé entre-temps, jamais un refus", async () => {
    telephone = '95000000';
    expect((await poster(accord)).status).toBe(409);
    expect(insertion()).toBeUndefined();
    telephone = 'inconnu';
    expect((await poster({ accord: false })).status).toBe(201);
    expect(insertion()).toEqual([15, 7, false, null, null, null]);
});
it("404 pour le locataire d'une autre agence, en lecture comme en écriture", async () => {
    expect((await poster(accord, url.replace('15', '99'))).status).toBe(404);
    expect((await request(app).get(url.replace('15', '99')).set('Authorization', jeton)).status).toBe(404);
    expect(insertion()).toBeUndefined();
});
it("exige le droit d'écriture", async () => {
    ecriture = false;
    expect((await poster(accord)).status).toBe(403);
});
it('donne les états de tous les propriétaires du compte', async () => {
    expect((await request(app).get('/api/locataires/accords-whatsapp').set('Authorization', jeton)).body).toEqual({ etats: { 15: 'accord' } });
});
