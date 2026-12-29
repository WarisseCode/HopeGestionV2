/** Catégories de dépenses de l'agence : cloisonnement, doublons, effet sur la dépense. */
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';

jest.mock('../../db/database', () => ({ __esModule: true, default: { query: jest.fn(), connect: jest.fn() } }));
let ecriture = true;
jest.mock('../../middleware/permissionMiddleware', () => {
    const passe = () => (_q: unknown, _r: unknown, next: () => void) => next();
    const ecrire = () => (_q: unknown, r: any, next: () => void) => (ecriture ? next() : r.status(403).json({}));
    return { __esModule: true, default: { canRead: passe, canWrite: ecrire, canDelete: passe, canValidate: passe } };
});

import pool from '../../db/database';
import expenseRouter from '../../routes/expenseRoutes';
import { cache } from '../../utils/cache';

const app = express();
app.use(express.json());
app.use('/api/expenses', expenseRouter);
const jeton = `Bearer ${jwt.sign({ id: 7, role: 'gestionnaire', email: 'a@test.dev' }, process.env.JWT_SECRET!, { expiresIn: '1h' })}`;
const url = '/api/expenses/categories';

let requetes: [string, any[]][];
let proprietaires: number[], existante: string | null;
beforeEach(() => {
    cache.del('tenant:owners:7'); requetes = []; ecriture = true; proprietaires = [3, 4]; existante = null;
    const query = async (sql: string, params: any[] = []) => {
        requetes.push([sql, params]);
        if (sql.includes('FROM owner_user')) return { rows: proprietaires.map(owner_id => ({ owner_id })) };
        if (sql.includes('INSERT INTO expense_categories_perso')) return { rows: [{ id: 12 }, { id: 11 }] };
        if (sql.includes('DELETE FROM expense_categories_perso')) return { rows: params[1] === '11' ? [{ id: 11 }] : [] };
        if (sql.includes('LIMIT 1')) return { rows: existante ? [{ name: existante }] : [] };
        if (sql.includes('UNION ALL')) return { rows: [{ id: 10, name: 'Autre' }, { id: -11, name: 'Vidange' }] };
        return { rows: [{ id: 1 }] };
    };
    (pool.query as jest.Mock).mockReset().mockImplementation(query);
    (pool.connect as jest.Mock).mockReset().mockResolvedValue({ query, release: jest.fn() });
});
const trouver = (bout: string) => requetes.find(([s]) => s.includes(bout));
const poster = (corps: object, u = url) => request(app).post(u).set('Authorization', jeton).send(corps);

it("liste : seulement les catégories des propriétaires du compte, « Autre » à la fin", async () => {
    const r = await request(app).get(url).set('Authorization', jeton);
    expect(r.body.map((c: any) => c.name)).toEqual(['Vidange', 'Autre']);
    expect(trouver('UNION ALL')![1]).toEqual([[3, 4]]);
});
it('ajout : pour tous les propriétaires du compte, nom nettoyé', async () => {
    const r = await poster({ name: '  Vidange   fosse ', is_deductible: true });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ id: -11, name: 'Vidange fosse', is_deductible: true, perso: true });
    expect(trouver('INSERT INTO expense_categories_perso')![1]).toEqual([[3, 4], 7, 'Vidange fosse', true]);
});
it('doublon refusé, avec le nom existant', async () => {
    existante = 'Gardiennage';
    const r = await poster({ name: 'gardiennage', is_deductible: false });
    expect(r.status).toBe(409);
    expect(r.body.message).toContain('Gardiennage');
    expect(trouver('INSERT')).toBeUndefined();
});
it.each([['vide', { name: '   ', is_deductible: true }], ['trop long', { name: 'x'.repeat(61), is_deductible: true }], ['sans choix fiscal', { name: 'Vidange' }]])('nom %s refusé', async (_n, corps) => {
    expect((await poster(corps)).status).toBe(400);
});
it("sans propriétaire, ou sans droit d'écriture : refus", async () => {
    proprietaires = [];
    expect((await poster({ name: 'Vidange', is_deductible: true })).status).toBe(422);
    ecriture = false;
    expect((await poster({ name: 'Vidange', is_deductible: true })).status).toBe(403);
    expect((await request(app).delete(`${url}/11`).set('Authorization', jeton)).status).toBe(403);
});
it("suppression limitée aux propriétaires du compte", async () => {
    expect((await request(app).delete(`${url}/11`).set('Authorization', jeton)).status).toBe(200);
    expect(trouver('DELETE')![1]).toEqual([[3, 4], '11']);
    expect((await request(app).delete(`${url}/99`).set('Authorization', jeton)).status).toBe(404);
});
it('la dépense mémorise le choix fiscal de la catégorie', async () => {
    expect((await poster({ amount: 5000, date_expense: '2026-12-01', category: 'Vidange', owner_id: 4 }, '/api/expenses')).status).toBe(201);
    const [sql, params] = trouver('INSERT INTO expenses')!;
    expect(sql).toContain('bool_and(is_deductible)');
    expect(params[9]).toEqual([3, 4]);
});
