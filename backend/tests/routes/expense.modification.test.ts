/** Modification d'une dépense : cloisonnement, justificatif conservé, effet fiscal, changement de propriétaire. */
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

let requetes: [string, any[]][];
let depense: any;
const corps = { amount: 9000, date_expense: '2026-12-01', category: 'Gardiennage', building_id: 5, supplier_name: 'BOA' };
beforeEach(() => {
    cache.del('tenant:owners:7'); requetes = []; ecriture = true;
    depense = { owner_id: 3, building_id: 5, lot_id: 8, category: 'Gardiennage', is_deductible: true, proof_url: '/uploads/expenses/a.pdf', status: 'paid', created_at: '2026-01-01' };
    const query = async (sql: string, params: any[] = []) => {
        requetes.push([sql, params]);
        if (sql.includes('FROM owner_user')) return { rows: [{ owner_id: 3 }, { owner_id: 4 }] };
        if (sql.includes('created_at\n')) return { rows: depense ? [depense] : [] };
        if (sql.includes('FROM buildings WHERE id')) return { rows: [{ owner_id: ({ 5: 3, 6: 4, 9: 99 } as any)[params[0]] }] };
        if (sql.includes('bool_and')) return { rows: [{ d: false }] };
        return { rows: [{ id: 1 }] };
    };
    (pool.query as jest.Mock).mockReset().mockImplementation(query);
    (pool.connect as jest.Mock).mockReset().mockResolvedValue({ query, release: jest.fn() });
});
const trouver = (bout: string) => requetes.find(([s]) => s.includes(bout));
const modifier = (o: object = {}) => request(app).put('/api/expenses/1').set('Authorization', jeton).send({ ...corps, ...o });

it('garde le justificatif, le lot et l\'effet fiscal quand ils ne changent pas', async () => {
    // proof_url envoyé par le client : ignoré, on ne peut pas faire pointer une dépense vers un autre fichier.
    expect((await modifier({ proof_url: 'https://ailleurs.test/x' })).status).toBe(200);
    expect(trouver('UPDATE expenses')![1]).toEqual(['1', 5, 8, 3, 'Gardiennage', '', 9000, '2026-12-01', 'BOA', '/uploads/expenses/a.pdf', true]);
});
it('retire le justificatif sur demande, et recalcule l\'effet fiscal si la catégorie change', async () => {
    await modifier({ retirer_justificatif: 'true', category: 'Vidange' });
    const v = trouver('UPDATE expenses')![1];
    expect([v[9], v[10]]).toEqual([null, false]);
});
it('changement de propriétaire : ligne déplacée avec le même numéro, sans le lot de l\'ancien immeuble', async () => {
    expect((await modifier({ building_id: 6 })).status).toBe(200);
    expect(trouver('UPDATE expenses')).toBeUndefined();
    expect(trouver('DELETE FROM expenses')![1]).toEqual(['1', 3]);
    expect(trouver('INSERT INTO expenses')![1].slice(0, 4)).toEqual(['1', 6, null, 4]);
    expect(requetes.filter(([s]) => s.includes("'app.current_owner_id', $1, true")).map(([, p]) => p[0])).toEqual(['3', '4']);
});
it.each([
    ["dépense d'une autre agence", 404, () => { depense = null; }, {}],
    ["immeuble d'une autre agence", 404, () => {}, { building_id: 9 }],
    ["propriétaire d'une autre agence", 403, () => {}, { building_id: '', owner_id: 99 }],
    ['montant nul', 400, () => {}, { amount: 0 }],
    ['sans droit d\'écriture', 403, () => { ecriture = false; }, {}],
])('refus : %s', async (_n, code, preparer, o) => {
    preparer();
    expect((await modifier(o)).status).toBe(code);
    expect(requetes.some(([s]) => /UPDATE expenses|DELETE FROM expenses|INSERT INTO expenses/.test(s))).toBe(false);
});
