/**
 * Règle commune « quels baux donnent un loyer » : un bail signé en ligne (statut 'signe')
 * doit compter partout comme un bail actif, et la génération des échéances ne doit pas
 * facturer deux fois un bail qui a déjà son échéancier.
 */
jest.mock('../../db/database', () => ({ __esModule: true, default: { query: jest.fn(), connect: jest.fn() } }));

import pool from '../../db/database';
import { bailAvecLoyer, bailEnVigueur, loyersDuMoisSql, prefinancementRestant } from '../../utils/loyersDuMois';
import { FinanceService } from '../../services/FinanceService';
import { DashboardService } from '../../services/DashboardService';
import { cache } from '../../utils/cache';

describe('Règle des loyers', () => {
    it('actif et signé en ligne, hors corbeille ; ni vente ni réservation pour les loyers', () => {
        expect(bailEnVigueur('l')).toBe("l.statut IN ('actif', 'signe') AND l.deleted_at IS NULL");
        expect(bailAvecLoyer('x')).toContain("COALESCE(x.type_contrat, 'location') NOT IN ('vente', 'reservation')");
    });

    it('charges dues et charges encaissées à part, dans le périmètre demandé', () => {
        const sql = loyersDuMoisSql('l.owner_id = $1');
        expect(sql).toContain('COALESCE(l.charges_mensuelles, 0)');
        expect(sql).toContain("LOWER(pa.type) IN ('loyer', 'charges')");
        expect(sql).toContain('AND l.owner_id = $1');
    });

    it('préfinancement : couvre les premiers mois non payés, puis plus rien', () => {
        const restes = (avance: number, payes: number[] = []) => [0, 1, 2, 3, 4].map(rang =>
            Math.round(prefinancementRestant({ loyer: 80000, charges: 5000, avance }, rang, payes.slice(0, rang).reduce((s, x) => s + x, 0))));
        expect(restes(2)).toEqual([170000, 85000, 0, 0, 0]);          // 2 mois, charges comprises
        expect(restes(160000)).toEqual(restes(2));                    // la même chose saisie en montant
        expect(restes(2, [85000])).toEqual([170000, 170000, 85000, 0, 0]); // premier loyer réglé à part
        expect(restes(2, [255000])[3]).toBe(0);                       // saisi aussi comme paiement : borné
        expect(restes(0)).toEqual([0, 0, 0, 0, 0]);
        expect(prefinancementRestant({ loyer: 0, charges: 0, avance: 3 }, 0, 0)).toBe(0);
        expect(prefinancementRestant({ loyer: 80000, charges: 0, avance: 3 }, -1, 0)).toBe(0);
    });

    it('génération des échéances : même règle, propriétaires du compte seulement', async () => {
        const query = jest.fn().mockResolvedValue({ rows: [] });
        (pool.connect as jest.Mock).mockResolvedValue({ query, release: jest.fn() });
        await FinanceService.generateMonthlySchedules(12, 2026, [5]);
        const [sql, params] = query.mock.calls.find(([s]) => String(s).includes('FROM leases l'))!;
        expect(sql).toContain(bailAvecLoyer('l'));
        expect(sql).toContain("l.type_paiement = 'echelonne' AND EXISTS");
        expect(params[2]).toEqual([5]);
    });

    it("tableau de bord : l'avance d'un locataire ne masque pas le retard d'un autre", async () => {
        cache.invalidatePrefix('dashboard:');
        const query = jest.fn(async (sql: string) => sql.includes('a_recouvrer')
            ? { rows: [{ attendu: '100000', reste: '40000', a_recouvrer: '30000' }] }
            // Encaissé 200 000 pour 100 000 attendus : l'ancien calcul affichait 0 impayé.
            : { rows: [{ total: '200000', count: '1' }] });
        const { summary } = await DashboardService.getKPIs({ query } as any, [5], false);
        expect(summary).toMatchObject({ loyersEncaisses: 200000, loyersImpayes: 40000, montantARecouvrer: 30000 });
    });
});
