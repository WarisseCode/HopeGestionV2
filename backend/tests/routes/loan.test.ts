/** Prêts : tableau d'amortissement, clôture anticipée, annulation, cloisonnement. */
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
import loanRouter from '../../routes/loanRoutes';
import { cache } from '../../utils/cache';
import { mensualite, tableauAmortissement } from '../../utils/amortissement';

describe('calcul', () => {
    it.each([[45_000_000, 5, 24, 1_974_212.54], [5_000_000, 15, 6, 870_169.05], [485_120, 20, 6, 85_634.73], [1_200_000, 0, 12, 100_000]])(
        '%d à %d %% sur %d mois : mensualité %d', (p, t, n, attendu) => expect(mensualite(p, t, n)).toBe(attendu));
    it.each([[45_000_000, 5, 24], [485_120, 20, 6], [1_000_000, 7.35, 240], [100_000, 0, 7], [300_000, 12, 1]])(
        'le capital remboursé est exactement le montant emprunté (%d, %d %%, %d mois)', (p, t, n) => {
            const l = tableauAmortissement(p, t, n);
            expect(l).toHaveLength(n);
            expect(Math.round(l.reduce((s, x) => s + x.capital, 0) * 100) / 100).toBe(p);
            expect(l.at(-1)!.reste).toBe(0);
            l.forEach(x => expect(x.capital + x.interets).toBeCloseTo(x.total, 2));
            // La dernière échéance n'absorbe que des arrondis
            expect(Math.abs(l.at(-1)!.total - mensualite(p, t, n))).toBeLessThan(2);
        });
    it('intérêts du premier mois : montant × taux annuel ÷ 12', () =>
        expect(tableauAmortissement(45_000_000, 5, 24)[0]).toMatchObject({ interets: 187_500, capital: 1_786_712.54, reste: 43_213_287.46 }));
});

describe('routes', () => {
    const app = express();
    app.use(express.json());
    app.use('/api/loans', loanRouter);
    const jeton = `Bearer ${jwt.sign({ id: 7, role: 'gestionnaire', email: 'a@test.dev' }, process.env.JWT_SECRET!, { expiresIn: '1h' })}`;
    let requetes: [string, any[]][];
    let pret: any, lignes: any[];
    beforeEach(() => {
        cache.del('tenant:owners:7'); requetes = []; ecriture = true;
        pret = { id: 1, owner_id: 3, status: 'active', amount: '300000', interest_rate: '12' };
        lignes = [{ id: 10, status: 'paid', solde_anticipe: false }, { id: 11, status: 'pending', solde_anticipe: false }];
        const query = async (sql: string, params: any[] = []) => {
            requetes.push([sql, params]);
            if (sql.includes('FROM owner_user')) return { rows: [{ owner_id: 3 }] };
            if (sql.includes('FROM loans WHERE id')) return { rows: pret ? [pret] : [] };
            if (sql.includes('FROM loan_payments WHERE id')) return { rows: lignes.filter(l => l.id === Number(params[0])) };
            if (sql.includes('SELECT id, solde_anticipe')) return { rows: lignes };
            return { rows: [{ id: 1 }] };
        };
        (pool.query as jest.Mock).mockReset().mockImplementation(query);
        (pool.connect as jest.Mock).mockReset().mockResolvedValue({ query, release: jest.fn() });
    });
    const ecritures = () => requetes.filter(([s]) => /UPDATE loan/.test(s));
    const put = (chemin: string, corps: object = {}) => request(app).put(`/api/loans/${chemin}`).set('Authorization', jeton).send(corps);

    it('clôture : intérêts futurs retirés, intérêts de la banque ajoutés, à la date donnée', async () => {
        expect((await put('1/close', { date: '2026-01-10', interets: 5000 })).status).toBe(200);
        const [solde, frais] = ecritures();
        expect(solde![0]).toMatch(/due_date > \$2::date THEN 0/);
        expect(solde![1]).toEqual([1, '2026-01-10']);
        expect(frais![1]).toEqual([1, 5000]);
        expect(requetes.some(([s]) => s === 'COMMIT')).toBe(true);
    });
    it('annuler la clôture rétablit les montants calculés, sans toucher aux échéances payées normalement', async () => {
        pret.status = 'paid'; lignes[1].solde_anticipe = true;
        expect((await put('1/reopen')).status).toBe(200);
        const t = tableauAmortissement(300000, 12, 2)[1]!;
        const u = ecritures().filter(([s]) => s.includes('loan_payments'));
        expect(u).toHaveLength(1);
        expect(u[0]![1]).toEqual([11, t.total, t.capital, t.interets]);
    });
    it('payer à une date passée ; annuler le paiement rouvre le prêt', async () => {
        expect((await put('1/installment/11/pay', { date: '2026-01-05' })).status).toBe(200);
        expect(ecritures()[0]![1]).toEqual([11, '2026-01-05']);
        requetes = []; pret.status = 'paid';
        expect((await put('1/installment/10/unpay')).status).toBe(200);
        expect(ecritures().some(([s]) => s.includes("loans SET status = 'active'"))).toBe(true);
    });
    it.each([
        ['prêt d\'une autre agence', 404, '1/close', {}, () => { pret = null; }],
        ['clôture d\'un prêt remboursé', 400, '1/close', {}, () => { pret.status = 'paid'; }],
        ['date future', 400, '1/installment/11/pay', { date: '2999-01-01' }, () => {}],
        ['date impossible', 400, '1/close', { date: '2026-02-31' }, () => {}],
        ['intérêts négatifs', 400, '1/close', { interets: -1 }, () => {}],
        ['échéance déjà payée', 400, '1/installment/10/pay', {}, () => {}],
        ['annuler une échéance non payée', 400, '1/installment/11/unpay', {}, () => {}],
        ['annuler une échéance soldée par clôture', 409, '1/installment/10/unpay', {}, () => { lignes[0].solde_anticipe = true; }],
        ['rouvrir sans clôture', 400, '1/reopen', {}, () => {}],
        ['sans droit d\'écriture', 403, '1/close', {}, () => { ecriture = false; }],
    ])('refus : %s', async (_n, code, chemin, corps, preparer) => {
        preparer();
        const r = await put(chemin, corps);
        expect(r.status).toBe(code);
        expect(ecritures()).toHaveLength(0);
    });
});
