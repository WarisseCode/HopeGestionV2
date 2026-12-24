/**
 * POST /api/reservations/public (T-150) : route ouverte à tous qui écrit en base.
 * Faux client SQL : les réponses dépendent du texte de la requête, pas de leur ordre.
 */
import request from 'supertest';
import express from 'express';

jest.mock('../../db/database', () => ({ __esModule: true, default: { query: jest.fn(), connect: jest.fn() } }));
jest.mock('../../middleware/tenantGuard', () => ({ tenantGuard: (_q: any, _s: any, next: any) => next() }));

import pool from '../../db/database';
import reservationRoutes from '../../routes/reservationRoutes';

const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use('/api/reservations', reservationRoutes);

const LOT = { id: 7, loyer_mensuel: '155000.00', ref_lot: 'A1', est_immeuble_entier: false, immeuble_nom: 'Akpakpa', owner_id: 3 };
let bd: { lot: any; client: any; doublon: any; panneInsert: boolean };
const query = jest.fn(async (sql: string, _params?: any[]) => {
    if (/FROM lots l JOIN buildings b/.test(sql)) return { rows: bd.lot ? [bd.lot] : [] };
    if (/FROM tenants/.test(sql)) return { rows: bd.client ? [bd.client] : [] };
    if (/SELECT reference_bail FROM leases/.test(sql)) return { rows: bd.doublon ? [bd.doublon] : [] };
    if (/INSERT INTO tenants/.test(sql)) return { rows: [{ id: 50 }] };
    if (/nextval/.test(sql)) return { rows: [{ id: 812 }] };
    if (/INSERT INTO leases/.test(sql) && bd.panneInsert) throw new Error('panne');
    return { rows: [] };
});
const release = jest.fn();
const appel = (motif: RegExp) => query.mock.calls.find(([sql]) => motif.test(sql));

let ip = 0;
const demain = () => new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
const envoyer = (corps: object = {}, adresse = `10.0.0.${++ip}`) => request(app).post('/api/reservations/public')
    .set('X-Forwarded-For', adresse)
    .send({ lot_id: '7', nom: 'Koffi', prenoms: 'Jean', telephone: '01 97 00 00 01', date_debut: demain(), type_projet: 'location', ...corps });

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    bd = { lot: LOT, client: null, doublon: null, panneInsert: false };
    (pool.connect as jest.Mock).mockResolvedValue({ query, release });
    (pool.query as jest.Mock).mockResolvedValue({ rows: [] });
});

it('nouveau visiteur : prospect de cette agence, réservation, gestionnaires prévenus', async () => {
    const res = await envoyer();
    expect(res.status).toBe(201);
    expect(res.body.reference).toMatch(/^RES-WEB-\d{4}-0812$/);
    expect(appel(/INSERT INTO tenants/)![0]).toContain("'Prospect'");
    expect(appel(/INSERT INTO tenants/)![1]).toEqual(['Koffi', 'Jean', null, '+2290197000001', 3]);
    expect(appel(/INSERT INTO leases/)![1]).toEqual(expect.arrayContaining([812, 50, 7, 3, 155000, 7750]));
    const [sql, params] = (pool.query as jest.Mock).mock.calls[0];
    expect(sql).toContain('INSERT INTO notifications');
    expect(sql).toContain('ou.owner_id = $1 AND ou.is_active = TRUE');
    expect(params[0]).toBe(3);
    expect(params[2]).toContain('Jean Koffi (+2290197000001)');
    expect(release).toHaveBeenCalledTimes(1);
});

it("le client n'est cherché que dans l'agence du bien", async () => {
    await envoyer();
    const [sql, params] = appel(/FROM tenants/)!;
    expect(sql).toContain('owner_id IS NOT DISTINCT FROM $1');
    expect(params).toEqual([3, '97000001']);
});

it('client connu : réutilisé, et un nom différent est signalé au gestionnaire', async () => {
    bd.client = { id: 9, nom: 'DOSSOU', prenoms: 'Awa' };
    expect((await envoyer({ message: 'Bonjour' })).status).toBe(201);
    expect(appel(/INSERT INTO tenants/)).toBeUndefined();
    expect(appel(/INSERT INTO leases/)![1]).toEqual(expect.arrayContaining([
        9, 'Réservation Web - Projet: location. Message: Bonjour [Nom indiqué dans la demande : Jean Koffi]']));
});

it('client connu sous le même nom (casse et ordre indifférents) : rien à signaler', async () => {
    bd.client = { id: 9, nom: 'JEAN', prenoms: 'koffi' };
    await envoyer();
    expect(appel(/INSERT INTO leases/)![1]).toEqual(expect.arrayContaining(['Réservation Web - Projet: location. Message: ']));
});

it('même demande encore en attente : référence existante, rien de créé, pas de notification', async () => {
    bd.client = { id: 9, nom: 'Koffi', prenoms: 'Jean' };
    bd.doublon = { reference_bail: 'RES-WEB-2026-0001' };
    const res = await envoyer();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ reference: 'RES-WEB-2026-0001', deja_enregistree: true });
    expect(appel(/INSERT/)).toBeUndefined();
    expect(pool.query).not.toHaveBeenCalled();
});

it('bien occupé, supprimé ou non publié : 409, rien de créé', async () => {
    bd.lot = null;
    expect((await envoyer()).status).toBe(409);
    const sql = appel(/FROM lots l/)![0];
    for (const regle of ['l.deleted_at IS NULL', 'b.deleted_at IS NULL', 'b.publie', "LOWER(l.statut) IN"]) expect(sql).toContain(regle);
    expect(appel(/INSERT/)).toBeUndefined();
    expect(release).toHaveBeenCalledTimes(1);
});

it.each([
    ['téléphone bidon', { telephone: 'abc' }],
    ['date passée', { date_debut: '2001-01-01' }],
    ['nom vide', { nom: '   ' }],
    ['projet inconnu', { type_projet: 'autre' }],
    ['identifiant de bien piégé', { lot_id: '7 OR 1=1' }],
])('%s : 400, base non touchée', async (_cas, corps) => {
    expect((await envoyer(corps)).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
});

it('panne en cours de route : ROLLBACK (pas de client orphelin), connexion rendue', async () => {
    bd.panneInsert = true;
    expect((await envoyer()).status).toBe(500);
    expect(appel(/^ROLLBACK$/)).toBeDefined();
    expect(appel(/^COMMIT$/)).toBeUndefined();
    expect(release).toHaveBeenCalledTimes(1);
});

it("une notification en échec n'annule pas la demande", async () => {
    (pool.query as jest.Mock).mockRejectedValue(new Error('panne'));
    expect((await envoyer()).status).toBe(201);
});

it("10 demandes acceptées par heure et par connexion ; les erreurs de saisie ne comptent pas", async () => {
    for (let i = 0; i < 12; i++) expect((await envoyer({ telephone: 'abc' }, '10.9.9.9')).status).toBe(400);
    for (let i = 0; i < 10; i++) expect((await envoyer({}, '10.9.9.9')).status).toBe(201);
    expect((await envoyer({}, '10.9.9.9')).status).toBe(429);
    expect((await envoyer({}, '10.9.9.8')).status).toBe(201);
});

it("isolation RLS : contexte neutre, puis agence du bien pour la seule transaction (T-151)", async () => {
    await envoyer();
    const ordre = query.mock.calls.map(([sql]) => sql);
    const rang = (motif: RegExp) => ordre.findIndex((sql) => motif.test(sql));
    expect(ordre[0]).toContain("set_config('app.current_owner_id', '-1', false)");
    expect(rang(/^BEGIN$/)).toBe(1);
    const agence = rang(/set_config\('app\.current_owner_id', \$1::text, true\)/);
    expect(query.mock.calls[agence][1]).toEqual(['3']);
    expect(agence).toBeGreaterThan(rang(/FROM lots l/));
    expect(agence).toBeLessThan(rang(/FROM tenants/));
});
