/**
 * Tests — GET /api/public/lots : biens à la corbeille exclus de la page publique.
 *
 * Bug signalé par l'utilisateur : des biens restaient visibles publiquement alors
 * qu'ils n'apparaissaient plus dans son dashboard. Les deux requêtes publiques
 * (lots libres + immeubles entiers) n'avaient aucun filtre `deleted_at`, la requête
 * immeubles n'avait même aucun WHERE. Les filtres reprennent exactement ceux de
 * GET /api/biens/lots et GET /api/biens/immeubles (dashboard).
 *
 * La DB est mockée par un faux client qui applique aux fixtures les filtres
 * réellement présents dans le SQL construit par la route : sans les clauses
 * `deleted_at`, les lignes à la corbeille ressortent (contre-épreuve).
 */

import request from 'supertest';
import express from 'express';

jest.mock('../../db/database', () => ({
    __esModule: true,
    default: { query: jest.fn(), connect: jest.fn() },
}));

jest.mock('../../middleware/maintenanceMiddleware', () => ({
    getMaintenanceStatus: (_req: any, res: any) => res.json({}),
    emergencyDisableMaintenance: (_req: any, res: any) => res.json({}),
}));

import pool from '../../db/database';
import publicRouter from '../../routes/publicRoutes';

const app = express();
app.use(express.json());
app.use('/api/public', publicRouter);

// ── Fixtures ─────────────────────────────────────────────────────────────────

const DELETED = '2026-10-01T00:00:00Z';

// Migration 070 : seuls les immeubles loués en entier ET publiés apparaissent (via leur
// lot technique) ; les autres immeubles n'apparaissent qu'à travers leurs lots.
const buildings = [
    { id: 1, nom: 'Résidence Active', statut: 'actif', deleted_at: null, mode_location: 'lots', publie: false },
    { id: 2, nom: 'Immeuble Corbeille', statut: 'actif', deleted_at: DELETED, mode_location: 'lots', publie: false },
    { id: 3, nom: 'Siège Entier', statut: 'actif', deleted_at: null, mode_location: 'entier', publie: true },
    { id: 4, nom: 'Entier Corbeille', statut: 'actif', deleted_at: DELETED, mode_location: 'entier', publie: true },
    { id: 5, nom: 'Entier Non Publié', statut: 'actif', deleted_at: null, mode_location: 'entier', publie: false },
    { id: 6, nom: 'Entier Loué', statut: 'actif', deleted_at: null, mode_location: 'entier', publie: true },
];

const lots = [
    { id: 10, building_id: 1, statut: 'libre', surface: 50, loyer_mensuel: 100000, deleted_at: null, est_immeuble_entier: false },
    { id: 11, building_id: 1, statut: 'libre', surface: 30, loyer_mensuel: 50000, deleted_at: DELETED, est_immeuble_entier: false },
    { id: 12, building_id: 2, statut: 'disponible', surface: 40, loyer_mensuel: 80000, deleted_at: null, est_immeuble_entier: false },
    { id: 13, building_id: 1, statut: 'occupe', surface: 70, loyer_mensuel: 150000, deleted_at: null, est_immeuble_entier: false },
    // Lots techniques des immeubles entiers
    { id: 30, building_id: 3, statut: 'disponible', surface: 400, loyer_mensuel: 900000, deleted_at: null, est_immeuble_entier: true,
      equipements: ['climatisation'], details_supplementaires: [{ label: 'Garage', valeur: '2 places' }, { label: 'Entretien' }] },
    { id: 31, building_id: 3, statut: 'disponible', surface: 400, loyer_mensuel: 700000, deleted_at: DELETED, est_immeuble_entier: true },
    { id: 40, building_id: 4, statut: 'disponible', surface: 300, loyer_mensuel: 500000, deleted_at: null, est_immeuble_entier: true },
    { id: 50, building_id: 5, statut: 'disponible', surface: 200, loyer_mensuel: 400000, deleted_at: null, est_immeuble_entier: true },
    { id: 60, building_id: 6, statut: 'occupe', surface: 250, loyer_mensuel: 450000, deleted_at: null, est_immeuble_entier: true },
];

const isFreeStatus = (s: string) => ['libre', 'vacant', 'disponible'].includes(s.toLowerCase());

// SQL sans commentaires, espaces normalisés (les commentaires de la route ne
// doivent pas fausser l'analyse des clauses).
const normalize = (sql: string) => sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ');

// Faux client : interprète uniquement les clauses dont dépendent ces tests.
const fakeQuery = jest.fn(async (sql: string) => {
    if (sql.includes('set_config')) return { rows: [] };

    const compact = normalize(sql);

    if (/FROM lots l JOIN buildings b/.test(compact)) {
        const filterLot = compact.includes('l.deleted_at IS NULL');
        const filterBuilding = compact.includes('b.deleted_at IS NULL');
        const excludeUnique = compact.includes('NOT l.est_immeuble_entier');
        const onlyLotsMode = compact.includes("b.mode_location = 'lots'");
        const rows = lots
            .filter((l) => isFreeStatus(l.statut))
            .filter((l) => !filterLot || l.deleted_at === null)
            .filter((l) => !excludeUnique || !l.est_immeuble_entier)
            .map((l) => ({ l, b: buildings.find((b) => b.id === l.building_id)! }))
            .filter(({ b }) => !filterBuilding || b.deleted_at === null)
            .filter(({ b }) => !onlyLotsMode || b.mode_location === 'lots')
            .map(({ l, b }) => ({ ...l, ref_lot: `L${l.id}`, immeuble_nom: b.nom }));
        return { rows };
    }

    if (/FROM buildings b JOIN lots l/.test(compact)) {
        const join = compact.slice(compact.indexOf('JOIN lots l'), compact.indexOf('WHERE'));
        const where = compact.slice(compact.indexOf('WHERE'), compact.indexOf('ORDER BY'));
        const rows = buildings
            .filter((b) => !where.includes('b.deleted_at IS NULL') || b.deleted_at === null)
            .filter((b) => !where.includes("b.mode_location = 'entier'") || b.mode_location === 'entier')
            .filter((b) => !where.includes('b.publie') || b.publie)
            .flatMap((b) => lots
                .filter((l) => l.building_id === b.id)
                .filter((l) => !join.includes('l.est_immeuble_entier') || l.est_immeuble_entier)
                .filter((l) => !join.includes('l.deleted_at IS NULL') || l.deleted_at === null)
                .filter((l) => !where.includes('LOWER(l.statut)') || isFreeStatus(l.statut))
                .map((l) => ({ ...l, building_id: b.id, titre: b.nom, immeuble_nom: b.nom })));
        return { rows };
    }

    throw new Error(`Requête inattendue : ${compact.slice(0, 80)}`);
});

const sqlOf = (pattern: RegExp) =>
    fakeQuery.mock.calls.map((c) => normalize(String(c[0]))).find((s) => pattern.test(s))!;

beforeEach(() => {
    fakeQuery.mockClear();
    (pool.connect as jest.Mock).mockResolvedValue({ query: fakeQuery, release: jest.fn() });
});

const lotIdsOf = (body: any[]) => body.filter((i) => !i.isBuilding).map((i) => i.id);
const buildingIdsOf = (body: any[]) => body.filter((i) => i.isBuilding).map((i) => i.buildingId);

// ── Lots ─────────────────────────────────────────────────────────────────────

describe('GET /api/public/lots — lots à la corbeille', () => {
    it('SQL : filtre corbeille sur le lot ET sur son immeuble, filtre de statut conservé', async () => {
        await request(app).get('/api/public/lots');
        const sql = sqlOf(/FROM lots l JOIN buildings b/);
        expect(sql).toContain("LOWER(l.statut) IN ('libre', 'vacant', 'disponible')");
        expect(sql).toContain('l.deleted_at IS NULL');
        expect(sql).toContain('b.deleted_at IS NULL');
    });

    it('lot actif d\'un immeuble actif → présent (non-régression)', async () => {
        const res = await request(app).get('/api/public/lots');
        expect(res.status).toBe(200);
        expect(lotIdsOf(res.body)).toContain(10);
    });

    it('lot à la corbeille → absent', async () => {
        const res = await request(app).get('/api/public/lots');
        expect(lotIdsOf(res.body)).not.toContain(11);
    });

    it('lot actif dont l\'immeuble est à la corbeille → absent', async () => {
        const res = await request(app).get('/api/public/lots');
        expect(lotIdsOf(res.body)).not.toContain(12);
    });

    it('lot occupé → toujours absent (filtre de statut inchangé)', async () => {
        const res = await request(app).get('/api/public/lots');
        expect(lotIdsOf(res.body)).not.toContain(13);
    });

    it('lot technique d\'un immeuble entier → jamais listé comme un lot', async () => {
        const res = await request(app).get('/api/public/lots');
        expect(lotIdsOf(res.body)).not.toContain(30);
        expect(lotIdsOf(res.body)).not.toContain(50);
    });
});

// ── Immeubles ────────────────────────────────────────────────────────────────

describe('GET /api/public/lots — immeubles (loués en entier et publiés uniquement)', () => {
    it('SQL : corbeille de l\'immeuble et du lot technique, mode entier, publié, lot libre', async () => {
        await request(app).get('/api/public/lots');
        const sql = sqlOf(/FROM buildings b JOIN lots l/);
        const join = sql.slice(sql.indexOf('JOIN lots l'), sql.indexOf('WHERE'));
        const where = sql.slice(sql.indexOf('WHERE'), sql.indexOf('ORDER BY'));
        expect(join).toContain('l.est_immeuble_entier');
        expect(join).toContain('l.deleted_at IS NULL');
        expect(where).toContain('b.deleted_at IS NULL');
        expect(where).toContain("b.mode_location = 'entier'");
        expect(where).toContain('b.publie');
    });

    it('immeuble entier publié et libre → présent, id = son lot technique (réservable)', async () => {
        const res = await request(app).get('/api/public/lots');
        const b3 = res.body.find((i: any) => i.isBuilding && i.buildingId === 3);
        expect(b3).toMatchObject({ id: 30, titre: 'Siège Entier', loyer: 900000, surface: 400 });
    });

    it('équipements puis détails libres saisis par le gestionnaire (migration 071)', async () => {
        const res = await request(app).get('/api/public/lots');
        const b3 = res.body.find((i: any) => i.isBuilding && i.buildingId === 3);
        expect(b3.amenities).toEqual(['Climatisation', 'Garage : 2 places', 'Entretien']);
    });

    it('immeuble « par lots » → jamais présenté comme un immeuble', async () => {
        const res = await request(app).get('/api/public/lots');
        expect(buildingIdsOf(res.body)).not.toContain(1);
    });

    it('immeuble entier à la corbeille, non publié ou déjà loué → absent', async () => {
        const res = await request(app).get('/api/public/lots');
        const ids = buildingIdsOf(res.body);
        expect(ids).not.toContain(4);
        expect(ids).not.toContain(5);
        expect(ids).not.toContain(6);
        expect(ids).toEqual([3]); // un seul lot technique actif (31 est à la corbeille)
    });
});
