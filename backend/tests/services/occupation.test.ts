/** Taux d'occupation : une seule règle pour les rapports et le tableau de bord. */
jest.mock('../../db/database', () => ({ __esModule: true, default: { query: jest.fn(), connect: jest.fn() } }));
import { FinanceService } from '../../services/FinanceService';
import { DashboardService } from '../../services/DashboardService';
import { lotLouable } from '../../utils/lotsLouables';

const client = (lots: any[], loyers = { attendu: '0', reste: '0' }, immeuble = true) => ({
    query: jest.fn(async (sql: string, _p?: any[]) => {
        if (sql.includes('SELECT id FROM buildings')) return { rows: immeuble ? [{ id: 1 }] : [] };
        if (sql.includes('AS loyer_vacant')) return { rows: lots };
        if (sql.includes('AS attendu, COALESCE(SUM(m.reste)')) return { rows: [loyers] };
        return { rows: [{ count: '0', total: '0', attendu: '0', reste: '0', a_recouvrer: '0' }] };
    }),
}) as any;
const lot = (id: number, nom: string, total: number, occupes: number, vacants: number, loyer = 0, reserves = 0) =>
    ({ id, nom, total: `${total}`, occupes: `${occupes}`, vacants: `${vacants}`, reserves: `${reserves}`, loyer_vacant: `${loyer}` });

it('tout le parc : totaux, loyer perdu et immeubles les moins remplis d\'abord', async () => {
    const c = client([lot(1, 'A', 4, 4, 0), lot(2, 'B', 5, 2, 2, 150000, 1), lot(3, 'C', 1, 0, 1, 50000)], { attendu: '400000', reste: '100000' });
    const { stats } = await FinanceService.getOccupationStats(c, [3], null);
    expect(stats).toMatchObject({ total_lots: 10, occupied_lots: 6, reserved_lots: 1, vacant_lots: 3, vacant_rent: 200000, occupancy_rate: 60 });
    expect(stats.buildings.map((b: any) => [b.nom, b.taux])).toEqual([['C', 0], ['B', 40], ['A', 100]]);
    expect(stats.financial_performance).toMatchObject({ total_due: 400000, total_paid: 300000, total_remaining: 100000, collection_efficiency: 75 });
});
it('parc vide : 0 %, sans division par zéro', async () => {
    const { stats } = await FinanceService.getOccupationStats(client([]), [3], null);
    expect(stats).toMatchObject({ total_lots: 0, occupancy_rate: 0, financial_performance: { collection_efficiency: 0 } });
});
it('immeuble d\'une autre agence : 404, aucun chiffre lu', async () => {
    const c = client([], undefined, false);
    await expect(FinanceService.getOccupationStats(c, [3], '9')).rejects.toMatchObject({ statusCode: 404 });
    expect(c.query.mock.calls.some(([s]: any[]) => s.includes('loyer_vacant'))).toBe(false);
});
it('compte à plusieurs propriétaires : chacun lu dans son contexte, puis additionné', async () => {
    const c = client([lot(1, 'A', 2, 1, 1, 10)], { attendu: '100', reste: '40' });
    const { stats } = await FinanceService.getOccupationStats(c, [3, 8], null);
    expect(stats).toMatchObject({ total_lots: 4, occupied_lots: 2, financial_performance: { total_due: 200, total_remaining: 80 } });
    expect(c.query.mock.calls.filter(([s]: any[]) => s.includes('set_config')).map(([, p]: any[]) => p)).toEqual([['3'], ['8']]);
});
it('le tableau de bord écarte la corbeille et les lots vendus partout', async () => {
    const c = client([]);
    await DashboardService.getKPIs(c, [9001], false);
    await DashboardService.getOwnerStats(c, [9001], false, 'gestionnaire');
    await DashboardService.getProprietaireStats(c, 9001);
    const lots = c.query.mock.calls.map(([s]: any[]) => s).filter((s: string) => s.includes('COUNT(*) FROM lots'));
    expect(lots).toHaveLength(8);
    lots.forEach((s: string) => expect(s).toContain(lotLouable()));
});
