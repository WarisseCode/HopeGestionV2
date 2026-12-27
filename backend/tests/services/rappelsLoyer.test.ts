/** Rappels de loyer aux locataires : étapes, texte, cloisonnement et absence de doublon. */
jest.mock('../../db/database', () => ({ __esModule: true, default: { query: jest.fn(), connect: jest.fn() } }));
import pool from '../../db/database';
import { aAfficher, envoyerRappelsLoyer, etapeDuJour, pourChaqueBailleur, texteRappel } from '../../services/RappelsLoyerService';
import { cache } from '../../utils/cache';

const E = { lease_id: 4, user_id: 9, logement: 'A01, Akpakpa', echeance: '2027-01-05', montant: 85000, jours: 5, tolerance: 0, a_venir: false };

it('étapes : 5 jours avant, le jour même, 3 jours après, puis plus rien', () => {
    expect([6, 5, 1, 0, -1, -2, -3, -5, -6].map(j => etapeDuJour(j)))
        .toEqual([null, 'avant', 'avant', 'jour', null, null, 'retard', 'retard', null]);
    expect([-3, -9, -10, -12, -13].map(j => etapeDuJour(j, 10))).toEqual([null, null, 'retard', 'retard', null]); // tolérance du bail
});
it('texte : mois, logement, date et montant', () => {
    expect(texteRappel(E, 'avant').message).toContain('Votre loyer de janvier 2027 (A01, Akpakpa) est à payer au plus tard le 05/01/2027. Reste à payer : 85 000 FCFA.');
    expect(texteRappel({ ...E, jours: -3 }, 'retard')).toMatchObject({ titre: 'Loyer en retard', type: 'error' });
    expect(texteRappel({ ...E, jours: -3 }, 'retard').message).toContain('il y a 3 jours');
});
it('bandeau : le mois en cours et les échéances proches, sinon les prochaines', () => {
    const loin = { a_venir: true, jours: 20 }, proche = { a_venir: true, jours: 4 }, retard = { a_venir: false, jours: -8 };
    expect(aAfficher([retard, proche, loin])).toEqual([retard, proche]);
    expect(aAfficher([loin])).toEqual([loin]);
});

const client = (o: { deja?: boolean; erreurChez?: number } = {}) => {
    const appels: [string, any[]][] = [];
    let owner = 0;
    const query = jest.fn(async (sql: string, p: any[] = []) => {
        appels.push([sql, p]);
        if (sql.includes('set_config')) { owner = Number(p[0]); return { rows: [] }; }
        if (sql.includes('FROM owners')) return { rows: [{ id: 1 }, { id: 2 }] };
        if (sql.includes('WITH courant')) {
            if (owner === o.erreurChez) throw new Error('donnée incohérente');
            return { rows: [{ ...E, lease_id: owner }] };
        }
        if (sql.includes('INSERT INTO rappels_loyer')) return { rows: o.deja ? [] : [{ lease_id: owner }] };
        if (sql.includes('SELECT 1 FROM leases')) return { rows: p[1] === 2 ? [{}] : [] };
        return { rows: [] };
    });
    (pool.connect as jest.Mock).mockResolvedValue({ query, release: jest.fn() });
    return { appels, query, notifs: () => appels.filter(([s]) => s.includes('INSERT INTO notifications')) };
};
it('une notification par bail, dans le contexte de chaque propriétaire', async () => {
    const c = client();
    expect(await envoyerRappelsLoyer()).toBe(2);
    expect(c.notifs()[0]![1]).toEqual([9, 'Loyer à payer bientôt', expect.any(String), 'warning', '/dashboard/locataire']);
    expect(c.appels.filter(([s]) => s.includes('set_config')).map(([s, p]) => [s.includes(', true)'), p[0]])).toEqual([[true, '1'], [true, '2']]);
});
it('rappel déjà envoyé : pas de doublon', async () => {
    const c = client({ deja: true });
    expect(await envoyerRappelsLoyer()).toBe(0);
    expect(c.notifs()).toHaveLength(0);
});
it("une erreur chez un propriétaire n'arrête pas les autres", async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    client({ erreurChez: 1 });
    expect(await envoyerRappelsLoyer()).toBe(1);
    log.mockRestore();
});
it('le compte ne lit que chez ses bailleurs, jamais rattaché par téléphone', async () => {
    cache.del('locataire:bailleurs:9');
    const c = client();
    expect(await pourChaqueBailleur({ query: c.query } as any, 9, async id => id)).toEqual([2]);
    expect(c.appels.some(([s]) => s.includes('telephone'))).toBe(false);
});
