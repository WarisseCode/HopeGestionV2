/**
 * Tests — Chambres, salles de bain et équipements des lots (T-124).
 *
 * Couvre :
 *  - l'utilitaire utils/lotEquipements (liste fermée, ordre canonique) ;
 *  - POST /api/biens/lots : validation, INSERT, et UPDATE qui ne touche aux
 *    nouveaux champs que s'ils sont envoyés (l'app mobile ne les connaît pas :
 *    elle ne doit pas les effacer) ;
 *  - GET /api/biens/lots : alias "nbPieces" (bug : PostgreSQL renvoyait
 *    « nbpieces », la valeur était perdue puis remise à 0 à l'enregistrement) ;
 *  - GET /api/public/lots(/:id) : équipements réels uniquement, aucune ville ni
 *    coordonnées inventées (plus de repli « Abidjan »), null si non renseigné.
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

jest.mock('../../middleware/subscriptionLimits', () => ({
    __esModule: true,
    checkPropertyLimit: (_req: any, _res: any, next: any) => next(),
}));

jest.mock('../../middleware/maintenanceMiddleware', () => ({
    getMaintenanceStatus: (_req: any, res: any) => res.json({}),
    emergencyDisableMaintenance: (_req: any, res: any) => res.json({}),
}));

import pool from '../../db/database';
import { protect } from '../../middleware/authMiddleware';
import bienRouter from '../../routes/bienRoutes';
import publicRouter from '../../routes/publicRoutes';
import {
    LOT_EQUIPEMENTS,
    isLotEquipement,
    normalizeLotEquipements,
    lotEquipementLabels,
} from '../../utils/lotEquipements';

const app = express();
app.use(express.json());
app.use('/api/biens', protect, bienRouter);
app.use('/api/public', publicRouter);

const token = jwt.sign({ id: 7, role: 'gestionnaire', email: 'g@test.dev' }, process.env.JWT_SECRET!, {
    expiresIn: '1h',
});
const auth = { Authorization: `Bearer ${token}` };

const query = pool.query as jest.Mock;

// ── Utilitaire ───────────────────────────────────────────────────────────────

describe('utils/lotEquipements', () => {
    it('contient les 6 équipements attendus, dans l\'ordre d\'affichage', () => {
        expect(LOT_EQUIPEMENTS.map((e) => e.code)).toEqual([
            'parking', 'securite', 'eau_courante', 'electricite', 'meuble', 'climatisation',
        ]);
    });

    it('isLotEquipement refuse les codes inconnus et les non-chaînes', () => {
        expect(isLotEquipement('parking')).toBe(true);
        expect(isLotEquipement('piscine')).toBe(false);
        expect(isLotEquipement(3)).toBe(false);
        expect(isLotEquipement(null)).toBe(false);
    });

    it('normalize : filtre, déduplique et remet dans l\'ordre canonique', () => {
        expect(normalizeLotEquipements(['climatisation', 'parking', 'parking', 'inconnu']))
            .toEqual(['parking', 'climatisation']);
        expect(normalizeLotEquipements(null)).toEqual([]);
        expect(normalizeLotEquipements('parking' as any)).toEqual([]);
    });

    it('labels : codes → libellés lisibles', () => {
        expect(lotEquipementLabels(['meuble', 'eau_courante'])).toEqual(['Eau courante', 'Meublé']);
        expect(lotEquipementLabels(undefined)).toEqual([]);
    });
});

// ── POST /api/biens/lots ─────────────────────────────────────────────────────

describe('POST /api/biens/lots — chambres, salles de bain, équipements', () => {
    beforeEach(() => query.mockReset());

    const mockBuildingThen = (row: any = { id: 42 }) => {
        query
            .mockResolvedValueOnce({ rows: [{ owner_id: 3 }] }) // SELECT owner_id FROM buildings
            .mockResolvedValueOnce({ rows: [row] }); // INSERT / UPDATE
    };

    it('création : les nouveaux champs sont insérés ($21..$23), équipements normalisés', async () => {
        mockBuildingThen();
        const res = await request(app).post('/api/biens/lots').set(auth).send({
            building_id: 5, reference: 'A01', nbChambres: 2, nbSallesBain: 0,
            equipements: ['climatisation', 'parking', 'parking'],
        });
        expect(res.status).toBe(200);
        const [sql, params] = query.mock.calls[1];
        expect(sql).toContain('nb_chambres, nb_salles_bain, equipements');
        expect(params.slice(20)).toEqual([2, 0, ['parking', 'climatisation']]);
    });

    it('création sans les nouveaux champs (app mobile) : NULL, pas d\'erreur', async () => {
        mockBuildingThen();
        const res = await request(app).post('/api/biens/lots').set(auth).send({ building_id: 5, reference: 'A02' });
        expect(res.status).toBe(200);
        expect(query.mock.calls[1][1].slice(20)).toEqual([null, null, null]);
    });

    it('mise à jour sans les nouveaux champs : ils ne sont pas réécrits', async () => {
        mockBuildingThen();
        const res = await request(app).post('/api/biens/lots').set(auth).send({ id: 9, building_id: 5, reference: 'A01' });
        expect(res.status).toBe(200);
        const [sql, params] = query.mock.calls[1];
        expect(sql).toContain('UPDATE lots');
        expect(sql).not.toMatch(/nb_chambres|nb_salles_bain|equipements/);
        expect(params).toHaveLength(21);
    });

    it('mise à jour avec les champs : SET ajouté, null et [] permettent d\'effacer', async () => {
        mockBuildingThen();
        const res = await request(app).post('/api/biens/lots').set(auth).send({
            id: 9, building_id: 5, reference: 'A01', nbChambres: null, equipements: [],
        });
        expect(res.status).toBe(200);
        const [sql, params] = query.mock.calls[1];
        expect(sql).toMatch(/nb_chambres = \$22/);
        expect(sql).toMatch(/equipements = \$23/);
        expect(sql).not.toMatch(/nb_salles_bain/);
        expect(params.slice(21)).toEqual([null, []]);
    });

    it.each([
        ['équipement inconnu', { equipements: ['piscine'] }],
        ['équipements pas un tableau', { equipements: 'parking' }],
        ['chambres négatives', { nbChambres: -1 }],
        ['salles de bain non numériques', { nbSallesBain: 'deux' }],
        ['chambres > 50', { nbChambres: 51 }],
    ])('400 si %s, sans écriture en base', async (_label, body) => {
        const res = await request(app).post('/api/biens/lots').set(auth).send({ building_id: 5, reference: 'A01', ...body });
        expect(res.status).toBe(400);
        expect(query).not.toHaveBeenCalled();
    });
});

// ── GET /api/biens/lots ──────────────────────────────────────────────────────

describe('GET /api/biens/lots — nbPieces et nouveaux champs', () => {
    beforeEach(() => query.mockReset());

    it('alias entre guillemets (sinon « nbpieces ») et valeurs renvoyées', async () => {
        query.mockResolvedValueOnce({
            rows: [
                { id: 1, nbPieces: 4, nbChambres: 2, nbSallesBain: 1, equipements: ['meuble', 'parking'] },
                { id: 2, nbPieces: null, nbChambres: null, nbSallesBain: null, equipements: null },
            ],
        });
        const res = await request(app).get('/api/biens/lots').set(auth);
        expect(res.status).toBe(200);
        expect(query.mock.calls[0][0]).toContain('l.nb_pieces as "nbPieces"');
        expect(res.body.lots[0]).toMatchObject({ nbPieces: 4, nbChambres: 2, nbSallesBain: 1, equipements: ['parking', 'meuble'] });
        expect(res.body.lots[1]).toMatchObject({ nbPieces: 0, nbChambres: null, nbSallesBain: null, equipements: [] });
    });
});

// ── API publique ─────────────────────────────────────────────────────────────

describe('GET /api/public/lots — données réelles uniquement', () => {
    const client = { query: jest.fn(), release: jest.fn() };

    beforeEach(() => {
        client.query.mockReset();
        (pool.connect as jest.Mock).mockResolvedValue(client);
    });

    it('équipements cochés, ville vide, coordonnées null, chambres null si non renseignées', async () => {
        client.query
            .mockResolvedValueOnce({ rows: [] }) // set_config
            .mockResolvedValueOnce({
                rows: [
                    { id: 1, type: 'Appartement', surface: 0, nb_pieces: 3, nb_chambres: 2, nb_salles_bain: 1,
                      equipements: ['meuble', 'securite'], ville: 'Cotonou', quartier: 'Akpakpa', latitude: '6.36', longitude: '2.44' },
                    { id: 2, type: 'Studio', surface: 0, nb_pieces: 1, nb_chambres: null, nb_salles_bain: null,
                      equipements: null, ville: null, quartier: null, latitude: null, longitude: null },
                ],
            })
            .mockResolvedValueOnce({ rows: [] }); // immeubles

        const res = await request(app).get('/api/public/lots');
        expect(res.status).toBe(200);
        const [withData, empty] = res.body;
        expect(withData).toMatchObject({
            chambres: 2, sallesBain: 1, ville: 'Cotonou', latitude: 6.36, longitude: 2.44,
            amenities: ['Sécurité du bâtiment', 'Meublé'],
        });
        expect(empty).toMatchObject({ chambres: null, sallesBain: null, ville: '', latitude: null, longitude: null, amenities: [] });
        // Description de secours sans « de 0m² » ni « situé » orphelin.
        expect(empty.description).toBe('Studio');
    });

    it('détail d\'un immeuble entier : plus de ville ni de coordonnées par défaut', async () => {
        client.query
            .mockResolvedValueOnce({ rows: [] }) // set_config
            .mockResolvedValueOnce({ rows: [] }) // pas de lot technique : immeuble « par lots » (ancien lien b-)
            .mockResolvedValueOnce({ rows: [{ id: 4, nom: 'Immeuble X', ville: null, latitude: null, longitude: null }] });
        const res = await request(app).get('/api/public/lots/b-4');
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ ville: '', latitude: null, longitude: null });
    });
});
