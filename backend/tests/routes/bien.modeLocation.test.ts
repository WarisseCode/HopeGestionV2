/**
 * Tests — type d'immeuble (T-125) : « par lots » ou « loué en entier ».
 *
 * Un immeuble loué en entier porte un lot technique (est_immeuble_entier) créé et
 * maintenu par l'API, pour que baux, paiements et réservations restent rattachés à
 * un lot. Ces tests couvrent les règles : création transactionnelle du lot technique,
 * refus des changements de type incohérents, et protection du lot technique.
 *
 * La base est simulée par un faux client qui répond selon le texte SQL (plus robuste
 * qu'une séquence de mockResolvedValueOnce quand l'ordre des requêtes varie).
 */

import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';

jest.mock('../../db/database', () => ({
    __esModule: true,
    default: { query: jest.fn(), connect: jest.fn() },
}));

jest.mock('../../middleware/tenantGuard', () => {
    const poolModule = require('../../db/database');
    return {
        tenantGuard: (req: any, _res: any, next: any) => {
            req.dbClient = poolModule.default;
            req.validOwnerIds = [3];
            req.resolvedOwnerId = 3;
            next();
        },
    };
});

jest.mock('../../middleware/permissionMiddleware', () => ({
    __esModule: true,
    default: {
        canRead: () => (_req: any, _res: any, next: any) => next(),
        canWrite: () => (_req: any, _res: any, next: any) => next(),
        canDelete: () => (_req: any, _res: any, next: any) => next(),
        canValidate: () => (_req: any, _res: any, next: any) => next(),
    },
}));

const mockLimitMessage = jest.fn();
jest.mock('../../middleware/subscriptionLimits', () => ({
    __esModule: true,
    checkPropertyLimit: (_req: any, _res: any, next: any) => next(),
    propertyLimitMessage: (...args: any[]) => mockLimitMessage(...args),
}));

jest.mock('../../services/notificationService', () => ({
    NotificationService: { notifyAdmins: jest.fn() },
}));

import pool from '../../db/database';
import { protect } from '../../middleware/authMiddleware';
import bienRouter from '../../routes/bienRoutes';

const app = express();
app.use(express.json());
app.use('/api/biens', protect, bienRouter);

const token = () => jwt.sign({ id: 7, role: 'gestionnaire', email: 'g@test.dev' }, process.env.JWT_SECRET!, { expiresIn: '1h' });

// ── Faux client SQL ─────────────────────────────────────────────────────────

interface FakeState {
    mode: 'lots' | 'entier';
    uniqueLotId: number | null;
    otherLots: number;
    leasesEnCours: number;
    videoUrl: string | null;
    photos: string[];
    lotIsTechnique: boolean;
}

let state: FakeState;
const calls = () => (pool.query as jest.Mock).mock.calls.map(c => String(c[0]));
const callWith = (re: RegExp) => (pool.query as jest.Mock).mock.calls.find(c => re.test(String(c[0])));

function install() {
    (pool.query as jest.Mock).mockImplementation(async (sql: string, params: any[] = []) => {
        if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql.trim())) return { rows: [] };
        if (/SELECT owner_id FROM buildings WHERE id = \$1/.test(sql)) return { rows: [{ owner_id: 3 }] };
        if (/SELECT b\.mode_location/.test(sql)) {
            return { rows: [{ mode_location: state.mode, lot_unique_id: state.uniqueLotId, autres_lots: String(state.otherLots) }] };
        }
        if (/FROM leases/.test(sql)) return { rows: [{ n: String(state.leasesEnCours) }] };
        if (/^\s*UPDATE buildings\s+SET nom/.test(sql)) {
            return { rows: [{ id: params[18], owner_id: 3, type: 'Bureau', photos: state.photos, video_url: state.videoUrl, photos_publiques: [] }] };
        }
        if (/INSERT INTO buildings/.test(sql)) {
            return { rows: [{ id: 99, owner_id: 3, type: 'Bureau', photos: state.photos, video_url: state.videoUrl, photos_publiques: [] }] };
        }
        if (/UPDATE buildings SET mode_location/.test(sql)) {
            return { rows: [{ id: params[0], owner_id: 3, type: 'Bureau', mode_location: params[1] }] };
        }
        if (/INSERT INTO lots/.test(sql)) return { rows: [{ id: 500 }] };
        if (/SELECT owner_id, mode_location FROM buildings/.test(sql)) return { rows: [{ owner_id: 3, mode_location: state.mode }] };
        if (/UPDATE lots SET deleted_at/.test(sql) && /NOT est_immeuble_entier/.test(sql)) {
            return state.lotIsTechnique ? { rows: [], rowCount: 0 } : { rows: [{ id: params[0] }], rowCount: 1 };
        }
        if (/SELECT est_immeuble_entier FROM lots/.test(sql)) return { rows: [{ est_immeuble_entier: state.lotIsTechnique }] };
        return { rows: [], rowCount: 1 };
    });
}

beforeEach(() => {
    jest.clearAllMocks();
    mockLimitMessage.mockResolvedValue(null);
    state = { mode: 'lots', uniqueLotId: null, otherLots: 0, leasesEnCours: 0, videoUrl: null, photos: [], lotIsTechnique: false };
    install();
});

const postImmeuble = (body: Record<string, unknown>) =>
    request(app).post('/api/biens/immeubles').set('Authorization', `Bearer ${token()}`).send({ nom: 'Siège', ...body });

// ── POST /immeubles ─────────────────────────────────────────────────────────

describe('POST /api/biens/immeubles — type d\'immeuble', () => {
    it('sans clé de type : chemin historique, ni transaction ni lot technique', async () => {
        const res = await postImmeuble({});
        expect(res.status).toBe(200);
        const sqls = calls();
        expect(sqls).not.toContain('BEGIN');
        expect(sqls.some(s => /INSERT INTO lots/.test(s))).toBe(false);
        expect(sqls.some(s => /mode_location/.test(s))).toBe(false);
    });

    it('création en entier : BEGIN, immeuble, lot technique, COMMIT', async () => {
        const res = await postImmeuble({ modeLocation: 'entier', publie: true });
        expect(res.status).toBe(200);
        expect(res.body.lotUniqueId).toBe(500);
        const sqls = calls().map(s => s.trim());
        const iBegin = sqls.indexOf('BEGIN');
        const iInsertB = sqls.findIndex(s => /INSERT INTO buildings/.test(s));
        const iInsertL = sqls.findIndex(s => /INSERT INTO lots/.test(s));
        const iCommit = sqls.indexOf('COMMIT');
        expect(iBegin).toBeGreaterThanOrEqual(0);
        expect(iBegin).toBeLessThan(iInsertB);
        expect(iInsertB).toBeLessThan(iInsertL);
        expect(iInsertL).toBeLessThan(iCommit);

        const lotInsert = callWith(/INSERT INTO lots/)!;
        expect(lotInsert[0]).toContain('est_immeuble_entier');
        expect(lotInsert[1]).toEqual([99, 3, 'Immeuble entier', 'Bureau']);

        const modeUpdate = callWith(/UPDATE buildings SET mode_location/)!;
        expect(modeUpdate[0]).toContain('publie = $3');
        expect(modeUpdate[1].slice(0, 3)).toEqual([99, 'entier', true]);
        expect(modeUpdate[0]).toContain('total_lots');
    });

    it('limite du forfait atteinte : 403, aucune écriture', async () => {
        mockLimitMessage.mockResolvedValue('Limite atteinte');
        const res = await postImmeuble({ modeLocation: 'entier' });
        expect(res.status).toBe(403);
        expect(res.body.message).toBe('Limite atteinte');
        expect(calls().some(s => /INSERT/.test(s))).toBe(false);
    });

    it('passage en entier d\'un immeuble qui a déjà des lots : 409, aucune écriture', async () => {
        state.otherLots = 2;
        const res = await postImmeuble({ id: 5, modeLocation: 'entier' });
        expect(res.status).toBe(409);
        expect(res.body.message).toContain('2 lot(s)');
        expect(calls().some(s => /UPDATE buildings/.test(s))).toBe(false);
    });

    it('retour en « par lots » avec un bail en cours : 409', async () => {
        state.mode = 'entier';
        state.uniqueLotId = 40;
        state.leasesEnCours = 1;
        const res = await postImmeuble({ id: 5, modeLocation: 'lots' });
        expect(res.status).toBe(409);
        expect(calls().some(s => /UPDATE buildings/.test(s))).toBe(false);
    });

    it('retour en « par lots » sans bail : lot technique en corbeille, immeuble dépublié', async () => {
        state.mode = 'entier';
        state.uniqueLotId = 40;
        const res = await postImmeuble({ id: 5, modeLocation: 'lots', publie: true });
        expect(res.status).toBe(200);
        expect(res.body.lotUniqueId).toBeNull();
        const modeUpdate = callWith(/UPDATE buildings SET mode_location/)!;
        expect(modeUpdate[1]).toEqual(expect.arrayContaining(['lots', false]));
        const del = callWith(/UPDATE lots SET deleted_at/)!;
        expect(del[1][0]).toBe(40);
        expect(calls()).toContain('COMMIT');
    });

    it('photos publiques filtrées sur la galerie, vidéo refusée sans URL', async () => {
        const res = await postImmeuble({
            modeLocation: 'entier',
            photos: ['a.jpg', 'b.jpg'],
            photosPubliques: ['b.jpg', 'pirate.jpg', 'b.jpg'],
            videoPublique: true,
        });
        expect(res.status).toBe(200);
        const [sql, params] = callWith(/UPDATE buildings SET mode_location/)!;
        expect(sql).toContain('photos_publiques');
        expect(params).toContain(JSON.stringify(['b.jpg']));
        expect(sql).toContain('video_publique');
        // pas de video_url → video_publique forcé à false
        const iVideo = (sql.match(/video_publique = \$(\d+)/) || [])[1];
        expect(params[Number(iVideo) - 1]).toBe(false);
    });

    it('caractéristiques d\'un immeuble entier enregistrées sur son lot technique', async () => {
        const res = await postImmeuble({
            modeLocation: 'entier',
            locationEntier: {
                loyer: 900000, superficie: 450.5, nbPieces: null, nbChambres: 4, nbSallesBain: 3,
                equipements: ['climatisation', 'parking'],
                details: [{ label: ' Garage ', valeur: '2 places' }, { label: 'garage' }, { label: 'Entretien' }],
            },
        });
        expect(res.status).toBe(200);
        const [sql, params] = callWith(/UPDATE lots\s+SET loyer_mensuel/)!;
        expect(sql).toContain('details_supplementaires');
        expect(sql).toContain('est_immeuble_entier');
        // Lot technique créé juste avant (id 500) ; doublon « garage » ignoré, espaces retirés.
        expect(params).toEqual([500, 900000, 450.5, null, 4, 3, ['parking', 'climatisation'],
            JSON.stringify([{ label: 'Garage', valeur: '2 places' }, { label: 'Entretien' }])]);
        // Écrit dans la même transaction, avant le COMMIT.
        const sqls = calls().map(x => x.trim());
        expect(sqls.findIndex(x => /UPDATE lots\s+SET loyer_mensuel/.test(x))).toBeLessThan(sqls.indexOf('COMMIT'));
    });

    it('immeuble par lots : locationEntier ignoré (aucune écriture sur un lot)', async () => {
        const res = await postImmeuble({
            modeLocation: 'lots',
            locationEntier: { loyer: 1, superficie: 1, nbChambres: 1 },
        });
        expect(res.status).toBe(200);
        expect(callWith(/UPDATE lots\s+SET loyer_mensuel/)).toBeUndefined();
    });

    it.each([
        ['loyer manquant', { superficie: 100, nbChambres: 2 }],
        ['superficie manquante', { loyer: 1000, nbChambres: 2 }],
        ['chambres manquantes', { loyer: 1000, superficie: 100 }],
    ])('caractéristique obligatoire absente (%s) : 400, aucune écriture', async (_l, loc) => {
        const res = await postImmeuble({ modeLocation: 'entier', locationEntier: loc });
        expect(res.status).toBe(400);
        expect(calls().some(x => /INSERT|UPDATE/.test(x))).toBe(false);
    });

    it.each([
        ['lettres dans le nombre de chambres', { loyer: 1000, superficie: 100, nbChambres: 'abc' }],
        ['détail sans nom', { loyer: 1000, superficie: 100, nbChambres: 1, details: [{ label: '  ', valeur: 'x' }] }],
        ['nom de détail trop long', { loyer: 1000, superficie: 100, nbChambres: 1, details: [{ label: 'x'.repeat(61) }] }],
        ['équipement inconnu', { loyer: 1000, superficie: 100, nbChambres: 1, equipements: ['piscine'] }],
    ])('saisie invalide (%s) : 400', async (_l, loc) => {
        const res = await postImmeuble({ modeLocation: 'entier', locationEntier: loc });
        expect(res.status).toBe(400);
    });

    it('modeLocation invalide : 400 (validation)', async () => {
        const res = await postImmeuble({ modeLocation: 'moitie' });
        expect(res.status).toBe(400);
    });
});

// ── POST /lots et DELETE /lots ──────────────────────────────────────────────

describe('lots d\'un immeuble loué en entier', () => {
    it('ajout d\'un lot dans un immeuble entier : 400', async () => {
        state.mode = 'entier';
        const res = await request(app)
            .post('/api/biens/lots')
            .set('Authorization', `Bearer ${token()}`)
            .send({ building_id: 5, reference: 'A1', type: 'Bureau', loyer: 1000 });
        expect(res.status).toBe(400);
        expect(res.body.message).toContain('loué en entier');
        expect(calls().some(s => /INSERT INTO lots/.test(s))).toBe(false);
    });

    it('suppression du lot technique : 409', async () => {
        state.lotIsTechnique = true;
        const res = await request(app).delete('/api/biens/lots/40').set('Authorization', `Bearer ${token()}`);
        expect(res.status).toBe(409);
        expect(res.body.message).toContain('immeuble loué en entier');
    });

    it('suppression d\'un lot ordinaire : inchangée (200)', async () => {
        const res = await request(app).delete('/api/biens/lots/41').set('Authorization', `Bearer ${token()}`);
        expect(res.status).toBe(200);
    });
});
