/** Page Relances : calcul des mois dus, cas douteux, et envoi recalculé côté serveur. */
jest.mock('../../db/database', () => ({ __esModule: true, default: { query: jest.fn(), connect: jest.fn() } }));
import { calculerRelances, LigneMois, relancer } from '../../services/RelancesService';

const L = (n: number, o: Partial<LigneMois> = {}): LigneMois => {
    const d = new Date(2026, 11 + n, 5);
    const echeance = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-05`;
    return {
        n, lease_id: 1, attendu: 80000, paye: 0, echeance, jours: Math.round((Date.UTC(2026, 11 + n, 5) - Date.UTC(2026, 11, 29)) / 864e5),
        prefinance: 0, avant_entree: false, inconnu: false, hors_bail: false, tenant_id: 15, user_id: 9, nom: 'Koffi AGBODJAN', telephone: '97123456', logement: 'A01', charges: false, ...o,
    };
};
const calc = (l: LigneMois[], avant = true) => calculerRelances(l, avant, 'Agence du Lac');
const retard = (l: LigneMois[], avant = true) => calc(l, avant).find(r => r.type === 'retard');

it('réclame les mois précédents et le mois en cours, ou le mois en cours seul', () => {
    const l = [L(-2), L(-1), L(0)];
    expect(retard(l)).toMatchObject({ montant: 240000, periode: 'octobre à décembre 2026', compte: true, telephone: '+2290197123456', a_verifier: null });
    expect(retard(l)!.texte).toContain('- A01 : loyer d\'octobre 2026, 80 000 FCFA');
    expect(retard(l, false)).toMatchObject({ montant: 80000, periode: 'décembre 2026' });
});
it('un loyer payé le mois suivant ne laisse pas de faux impayé', () => {
    expect(retard([L(-2, { paye: 80000 }), L(-1), L(0, { paye: 160000 })])).toBeUndefined();
    // Le paiement solde d'abord le mois le plus ancien.
    expect(retard([L(-2), L(-1, { paye: 80000 }), L(0, { paye: 80000 })])).toMatchObject({ montant: 80000, periode: 'novembre 2026' });
});
it('ignore les mois antérieurs à la saisie, préfinancés ou hors bail', () => {
    expect(retard([L(-3, { inconnu: true }), L(-2, { prefinance: 80000 }), L(-1, { hors_bail: true }), L(0, { paye: 80000 })])).toBeUndefined();
});
it('signale les cas douteux au lieu de changer le montant des autres écrans', () => {
    expect(retard([L(0, { avant_entree: true })])).toMatchObject({ montant: 80000, a_verifier: "Bail commencé après l'échéance de ce mois" });
    expect(retard([L(-1, { paye: 160000 }), L(0)])).toMatchObject({ montant: 80000, a_verifier: '80 000 FCFA reçus en trop les mois précédents' });
});
it('déduit le préfinancement : rien à réclamer, ou seulement le complément', () => {
    expect(calc([L(-1, { prefinance: 80000 }), L(0, { prefinance: 80000 }), L(1, { prefinance: 80000 })])).toEqual([]);
    expect(retard([L(0, { prefinance: 50000 })])).toMatchObject({ montant: 30000, a_verifier: null });
    expect(retard([L(0, { prefinance: 50000 })])!.texte).toContain('(50 000 FCFA déjà reçus sur 80 000 FCFA)');
});
it('échéance proche : 7 jours, avance déduite, bail terminé exclu', () => {
    expect(calc([L(0, { paye: 80000 }), L(1)])).toMatchObject([{ type: 'proche', montant: 80000, jours: 7, periode: 'janvier 2027' }]);
    expect(calc([L(0, { paye: 110000 }), L(1)])).toMatchObject([{ montant: 50000 }]);
    expect(calc([L(0, { paye: 80000 }), L(1, { hors_bail: true })])).toEqual([]);
    expect(calc([L(0, { paye: 80000 }), L(1, { jours: 8 })])).toEqual([]);
});
it('regroupe les logements d\'un locataire, et la période tient en base', () => {
    const r = calc([L(0), L(0, { lease_id: 2, logement: 'B02' })]);
    expect(r).toHaveLength(1);
    expect(r[0]!.texte).toContain('Total : 160 000 FCFA');
    expect(retard([L(-3), L(0)].map((x, i) => ({ ...x, echeance: i ? '2026-12-05' : '2025-09-05' })))!.periode.length).toBeLessThanOrEqual(30);
});

const base = (lignes: Record<number, LigneMois[]>, deja = false) => {
    const appels: [string, any[]][] = [];
    const query = jest.fn(async (sql: string, p: any[] = []) => {
        appels.push([sql, p]);
        if (sql.includes('SELECT nom FROM users')) return { rows: [{ nom: 'Agence' }] };
        if (sql.includes('generate_series')) return { rows: lignes[p[0]] ?? [] };
        if (sql.includes('INSERT INTO relances')) return { rows: deja ? [] : [{ id: 1 }] };
        return { rows: [] };
    });
    return { client: { query } as any, notifs: () => appels.filter(([s]) => s.includes('INSERT INTO notifications')) };
};
it('ne notifie que les locataires demandés, chez les bailleurs du compte, avec un compte', async () => {
    const b = base({ 1: [L(0)], 2: [L(0, { tenant_id: 16, user_id: null }), L(0, { lease_id: 3, tenant_id: 17 })], 3: [L(0, { tenant_id: 99 })] });
    const r = await relancer(b.client, [1, 2], 7, [15, 16, 99].map(tenant_id => ({ tenant_id, type: 'retard' as const })), true, 'notification');
    expect(r).toEqual({ envoyees: [15], deja: [], sans_compte: [16], plus_du: [99] });
    expect(b.notifs()).toHaveLength(1);
    expect(b.notifs()[0]![1]).toEqual([9, 'Rappel : loyer non réglé', expect.stringContaining('80 000 FCFA'), 'error', '/dashboard/locataire']);
});
it('déjà notifié aujourd\'hui : rien ne repart ; WhatsApp : aucune notification', async () => {
    const d = base({ 1: [L(0)] }, true);
    expect(await relancer(d.client, [1], 7, [{ tenant_id: 15, type: 'retard' }], true, 'notification')).toMatchObject({ envoyees: [], deja: [15] });
    expect(d.notifs()).toHaveLength(0);
    const w = base({ 1: [L(0)] });
    expect(await relancer(w.client, [1], 7, [{ tenant_id: 15, type: 'retard' }], true, 'whatsapp')).toMatchObject({ envoyees: [15] });
    expect(w.notifs()).toHaveLength(0);
});
