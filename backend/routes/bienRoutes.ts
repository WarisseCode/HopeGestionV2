// backend/routes/bienRoutes.ts
import { Router, Response } from 'express';
import { body, param } from 'express-validator';
import * as dotenv from 'dotenv';
import { AuthenticatedRequest } from '../middleware/authMiddleware';
import { checkPropertyLimit } from '../middleware/subscriptionLimits';
import permissions from '../middleware/permissionMiddleware';
import { tenantGuard } from '../middleware/tenantGuard';
import { validate } from '../middleware/validate';
import { NotificationService } from '../services/notificationService';
// Filtre d'isolation par propriétaire : version unique et testée (utils/ownerScope.ts).
import { scopeByOwner } from '../utils/ownerScope';
import { isLotEquipement, normalizeLotEquipements } from '../utils/lotEquipements';
import { propertyLimitMessage } from '../middleware/subscriptionLimits';
import {
    isModeLocation, ModeLocation, LOT_IMMEUBLE_ENTIER_REF, STATUTS_BAIL_EN_COURS,
    sanitizePhotosPubliques, toStringArray, isDetailSupplementaire, normalizeDetails, DETAILS_MAX,
} from '../utils/immeubleMode';

dotenv.config();

const router = Router();

// POST = create OU update (id optionnel). Les formulaires envoient parfois "" pour
// les champs vides → checkFalsy traite "" comme absent (pas d'échec isInt/isFloat).
const immeubleRules = [
    body('id').optional({ nullable: true, checkFalsy: true }).isInt({ min: 1 }).withMessage('id invalide'),
    body('nom').notEmpty().withMessage('Le nom est obligatoire').bail().isString().isLength({ max: 200 }).withMessage('Nom trop long'),
    body('type').optional({ nullable: true }).isString().isLength({ max: 50 }).withMessage('Type invalide'),
    body('nombre_etages').optional({ nullable: true, checkFalsy: true }).isInt({ min: 0 }).withMessage("Nombre d'étages invalide"),
    body('total_lots').optional({ nullable: true, checkFalsy: true }).isInt({ min: 0 }).withMessage('Total lots invalide'),
    body('latitude').optional({ nullable: true, checkFalsy: true }).isFloat().withMessage('Latitude invalide'),
    body('longitude').optional({ nullable: true, checkFalsy: true }).isFloat().withMessage('Longitude invalide'),
    body('gestionnaire_id').optional({ nullable: true, checkFalsy: true }).isInt({ min: 1 }).withMessage('gestionnaire_id invalide'),
    body('photos').optional({ nullable: true }).isArray().withMessage('photos doit être un tableau'),
    // Migration 070 : type d'immeuble et ce qui est publié sur la page publique.
    body('modeLocation').optional().custom(isModeLocation).withMessage('Mode de location invalide (lots ou entier)'),
    body('publie').optional().isBoolean({ strict: true }).withMessage('publie doit être vrai ou faux'),
    body('photosPubliques').optional().isArray({ max: 10 }).withMessage('photosPubliques doit être une liste (10 au plus)'),
    body('videoPublique').optional().isBoolean({ strict: true }).withMessage('videoPublique doit être vrai ou faux'),
    // Caractéristiques d'un immeuble loué en entier, saisies dans son formulaire et
    // enregistrées sur son lot technique (c'est lui que lit la page publique).
    body('locationEntier').optional({ nullable: true }).isObject().withMessage('locationEntier invalide')
        .bail().custom((v: any) => v === null || (
            v.loyer != null && v.superficie != null && v.nbChambres != null
        )).withMessage('Loyer, superficie et nombre de chambres sont obligatoires pour un immeuble loué en entier'),
    body('locationEntier.loyer').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Loyer invalide'),
    body('locationEntier.superficie').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Superficie invalide'),
    body('locationEntier.nbPieces').optional({ nullable: true }).isInt({ min: 0, max: 999 }).withMessage('Nombre de pièces invalide (0 à 999)'),
    body('locationEntier.nbChambres').optional({ nullable: true }).isInt({ min: 0, max: 999 }).withMessage('Nombre de chambres invalide (0 à 999)'),
    body('locationEntier.nbSallesBain').optional({ nullable: true }).isInt({ min: 0, max: 999 }).withMessage('Nombre de salles de bain invalide (0 à 999)'),
    body('locationEntier.equipements').optional({ nullable: true }).isArray({ max: 20 }).withMessage('equipements doit être une liste')
        .bail().custom((values: unknown[]) => values.every(isLotEquipement)).withMessage('Équipement inconnu'),
    body('locationEntier.details').optional({ nullable: true }).isArray({ max: DETAILS_MAX })
        .withMessage(`Détails : une liste de ${DETAILS_MAX} éléments au plus`)
        .bail().custom((values: unknown[]) => values.every(isDetailSupplementaire))
        .withMessage('Détail invalide : un nom (60 caractères max.) et une valeur facultative (120 max.)'),
];
const lotRules = [
    body('id').optional({ nullable: true, checkFalsy: true }).isInt({ min: 1 }).withMessage('id invalide'),
    body('building_id').optional({ nullable: true, checkFalsy: true }).isInt({ min: 1 }).withMessage('building_id invalide'),
    body('reference').notEmpty().withMessage('La référence du lot est obligatoire').bail().isString().isLength({ max: 100 }).withMessage('Référence invalide'),
    body('superficie').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).withMessage('Superficie invalide'),
    body('nbPieces').optional({ nullable: true, checkFalsy: true }).isInt({ min: 0 }).withMessage('Nombre de pièces invalide'),
    body('loyer').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).withMessage('Loyer invalide'),
    body('charges').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).withMessage('Charges invalides'),
    body('caution').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).withMessage('Caution invalide'),
    body('prix_vente').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).withMessage('Prix de vente invalide'),
    body('photos').optional({ nullable: true }).isArray().withMessage('photos doit être un tableau'),
    // Pas de checkFalsy ici : 0 chambre (studio, boutique) est une vraie valeur, pas un champ vide.
    // null = « non renseigné ».
    body('nbChambres').optional({ nullable: true }).isInt({ min: 0, max: 50 }).withMessage('Nombre de chambres invalide (0 à 50)'),
    body('nbSallesBain').optional({ nullable: true }).isInt({ min: 0, max: 50 }).withMessage('Nombre de salles de bain invalide (0 à 50)'),
    body('equipements').optional({ nullable: true }).isArray({ max: 20 }).withMessage('equipements doit être une liste')
        .bail().custom((values: unknown[]) => values.every(isLotEquipement)).withMessage('Équipement inconnu'),
];

// Champs ajoutés par la migration 069. Ils ne sont modifiés que s'ils sont présents dans le
// corps de la requête : un client qui ne les connaît pas (application mobile, ancienne version
// du site encore ouverte dans un onglet) ne doit pas les effacer en enregistrant un lot.
const LOT_OPTIONAL_FIELDS = [
    { key: 'nbChambres',   column: 'nb_chambres' },
    { key: 'nbSallesBain', column: 'nb_salles_bain' },
    { key: 'equipements',  column: 'equipements' },
] as const;

const lotOptionalValue = (key: string, value: unknown) => {
    if (value === null || value === undefined) return null;
    return key === 'equipements' ? normalizeLotEquipements(value) : Number(value);
};
const bienIdParam = [param('id').isInt({ min: 1 }).withMessage('Identifiant invalide')];

// Champs « type d'immeuble / publication » (migration 070). Comme pour les lots, ils ne sont
// traités que s'ils sont présents dans la requête : l'application mobile et les anciens
// onglets ne les envoient pas, et leur enregistrement ne doit rien changer à ces réglages.
const IMMEUBLE_MODE_KEYS = ['modeLocation', 'publie', 'photosPubliques', 'videoPublique', 'locationEntier'] as const;

const hasKey = (obj: unknown, key: string) =>
    !!obj && Object.prototype.hasOwnProperty.call(obj, key);

const placeholders = (values: readonly string[], offset: number) =>
    values.map((_, i) => `$${offset + i}`).join(', ');

const nullableNumber = (v: unknown): number | null =>
    v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);

/** Lot technique lu par GET /immeubles → caractéristiques affichées dans le formulaire. */
const formatLocationEntier = (raw: any) => (raw ? {
    loyer: nullableNumber(raw.loyer),
    superficie: nullableNumber(raw.superficie),
    nbPieces: nullableNumber(raw.nbPieces),
    nbChambres: nullableNumber(raw.nbChambres),
    nbSallesBain: nullableNumber(raw.nbSallesBain),
    equipements: normalizeLotEquipements(raw.equipements),
    details: normalizeDetails(raw.details),
} : null);

interface ModePlan {
    nextMode: ModeLocation;
    uniqueLotId: number | null;
}

/**
 * Pré-contrôles d'un changement de type d'immeuble, AVANT toute écriture.
 * Renvoie le plan à appliquer, ou l'erreur à retourner au client.
 */
async function planModeChange(
    dbClient: any, req: AuthenticatedRequest, buildingId: number | null
): Promise<{ plan?: ModePlan; error?: { status: number; message: string } }> {
    let currentMode: ModeLocation = 'lots';
    let uniqueLotId: number | null = null;
    let otherLots = 0;

    if (buildingId) {
        const cur = await dbClient.query(
            `SELECT b.mode_location,
                    (SELECT l.id FROM lots l
                      WHERE l.building_id = b.id AND l.est_immeuble_entier AND l.deleted_at IS NULL
                      LIMIT 1) AS lot_unique_id,
                    (SELECT COUNT(*) FROM lots l
                      WHERE l.building_id = b.id AND NOT l.est_immeuble_entier AND l.deleted_at IS NULL) AS autres_lots
               FROM buildings b WHERE b.id = $1`,
            [buildingId]
        );
        const row = cur.rows[0] || {};
        currentMode = isModeLocation(row.mode_location) ? row.mode_location : 'lots';
        uniqueLotId = row.lot_unique_id ?? null;
        otherLots = parseInt(row.autres_lots) || 0;
    }

    const nextMode: ModeLocation = isModeLocation(req.body.modeLocation) ? req.body.modeLocation : currentMode;

    if (nextMode === 'entier' && !uniqueLotId) {
        if (otherLots > 0) {
            return { error: { status: 409, message:
                `Cet immeuble contient déjà ${otherLots} lot(s). Supprimez-les avant de le louer en entier.` } };
        }
        // Le lot technique compte comme un bien dans la limite du forfait.
        const limit = await propertyLimitMessage(req.userId as number, req.userRole);
        if (limit) return { error: { status: 403, message: limit } };
    }

    if (nextMode === 'lots' && uniqueLotId) {
        const leases = await dbClient.query(
            `SELECT COUNT(*) AS n FROM leases
              WHERE lot_id = $1 AND deleted_at IS NULL AND statut IN (${placeholders(STATUTS_BAIL_EN_COURS, 2)})`,
            [uniqueLotId, ...STATUTS_BAIL_EN_COURS]
        );
        if (parseInt(leases.rows[0]?.n) > 0) {
            return { error: { status: 409, message:
                "Cet immeuble a un bail ou une réservation en cours : il ne peut pas repasser en location par lots." } };
        }
    }

    return { plan: { nextMode, uniqueLotId } };
}

/**
 * Applique type d'immeuble et publication après l'INSERT/UPDATE principal (même transaction) :
 * crée le lot technique d'un immeuble entier, ou le met à la corbeille au retour en « par lots ».
 */
async function applyModeAndPublication(
    dbClient: any, req: AuthenticatedRequest, saved: any, plan: ModePlan
): Promise<any> {
    const body = req.body;
    const entier = plan.nextMode === 'entier';
    const photos = hasKey(body, 'photos') ? body.photos : saved.photos;

    const sets: string[] = ['mode_location = $2'];
    const params: any[] = [saved.id, plan.nextMode];
    const add = (column: string, value: any) => { params.push(value); sets.push(`${column} = $${params.length}`); };

    // Seuls les immeubles entiers sont publiés : un immeuble « par lots » est dépublié.
    if (!entier) add('publie', false);
    else if (hasKey(body, 'publie')) add('publie', body.publie === true);

    if (hasKey(body, 'photosPubliques') || hasKey(body, 'photos')) {
        const selected = hasKey(body, 'photosPubliques') ? body.photosPubliques : saved.photos_publiques;
        add('photos_publiques', JSON.stringify(sanitizePhotosPubliques(selected, photos)));
    }
    if (hasKey(body, 'videoPublique')) add('video_publique', body.videoPublique === true && !!saved.video_url);
    if (entier) add('total_lots', 1);

    const updated = await dbClient.query(
        `UPDATE buildings SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *`,
        params
    );
    const building = updated.rows[0] || saved;

    let lotUniqueId = plan.uniqueLotId;
    if (entier && !lotUniqueId) {
        // Lot technique : loyer à 0 et statut « disponible » ; le gestionnaire renseigne
        // ensuite loyer, charges, surface… dans la fiche (formulaire de lot habituel).
        const lot = await dbClient.query(
            `INSERT INTO lots (building_id, owner_id, ref_lot, type, loyer_mensuel, statut, est_immeuble_entier)
             VALUES ($1, $2, $3, $4, 0, 'disponible', TRUE)
             RETURNING id`,
            [building.id, building.owner_id, LOT_IMMEUBLE_ENTIER_REF, building.type || 'Immeuble']
        );
        lotUniqueId = lot.rows[0].id;
    } else if (!entier && lotUniqueId) {
        // Corbeille plutôt que suppression : les anciens baux et paiements restent rattachés.
        await dbClient.query(
            'UPDATE lots SET deleted_at = NOW(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL',
            [lotUniqueId, req.userId]
        );
        lotUniqueId = null;
    }

    // Caractéristiques saisies dans le formulaire de l'immeuble → son lot technique.
    // Champs absents (null) = non renseignés ; le loyer est obligatoire (NOT NULL en base).
    const loc = body.locationEntier;
    if (entier && lotUniqueId && loc && typeof loc === 'object') {
        await dbClient.query(
            `UPDATE lots
                SET loyer_mensuel = $2, surface = $3, nb_pieces = $4, nb_chambres = $5,
                    nb_salles_bain = $6, equipements = $7, details_supplementaires = $8,
                    updated_at = CURRENT_TIMESTAMP
              WHERE id = $1 AND est_immeuble_entier`,
            [lotUniqueId, Number(loc.loyer) || 0, nullableNumber(loc.superficie), nullableNumber(loc.nbPieces),
             nullableNumber(loc.nbChambres), nullableNumber(loc.nbSallesBain),
             normalizeLotEquipements(loc.equipements), JSON.stringify(normalizeDetails(loc.details))]
        );
    }

    return { ...building, lotUniqueId };
}

// Repli sur 1 étage uniquement si la valeur est absente : `nombre_etages || 1`
// transformait 0 (plain-pied, accepté par immeubleRules : isInt({ min: 0 })) en 1.
const etagesOuDefaut = (value: unknown) =>
    value === undefined || value === null || value === '' ? 1 : value;

// ⚠️ RÈGLE ARCHITECTURE : Ne jamais utiliser pool.query() directement dans ce fichier.
// Toutes les requêtes doivent passer par req.dbClient fourni par tenantGuard.
// L'utilisation de pool.query() contournerait le Row-Level Security (RLS).

// GET /api/biens/immeubles : Récupérer la liste des immeubles
// [PATTERN RLS] - Remplacement de filterByOwner par tenantGuard
router.get('/immeubles', permissions.canRead('biens'), tenantGuard, async (req: AuthenticatedRequest, res: Response) => {
    // [PATTERN RLS] - Récupération du client DB isolé de la session
    const dbClient = (req as any).dbClient;

    try {
        const validOwnerIds: number[] = (req as any).validOwnerIds || [];
        const isAdmin = (req as any).userRole === 'admin';

        let ownerFilter = '';
        let queryParams: any[] = [];
        if (!isAdmin && validOwnerIds.length > 0) {
            ownerFilter = 'AND b.owner_id = ANY($1::int[])';
            queryParams = [validOwnerIds];
        } else if (!isAdmin) {
            ownerFilter = 'AND FALSE';
        }

        const query = `
            SELECT
                b.id, b.nom, b.type, b.adresse, b.ville, b.pays, b.description,
                b.photo_url as photo, b.owner_id, b.latitude, b.longitude,
                b.quartier, b.gestionnaire_id, b.statut, b.photos, b.video_url,
                b.plan_masse_url, b.nombre_etages, b.total_lots,
                b.mode_location as "modeLocation", b.publie,
                b.photos_publiques as "photosPubliques", b.video_publique as "videoPublique",
                MAX(CASE WHEN l.est_immeuble_entier THEN l.id END) as "lotUniqueId",
                -- Caractéristiques de l'immeuble entier (lot technique) : pré-remplissent son formulaire.
                (SELECT json_build_object(
                        'loyer', lu.loyer_mensuel, 'superficie', lu.surface, 'nbPieces', lu.nb_pieces,
                        'nbChambres', lu.nb_chambres, 'nbSallesBain', lu.nb_salles_bain,
                        'equipements', lu.equipements, 'details', lu.details_supplementaires)
                   FROM lots lu
                  WHERE lu.building_id = b.id AND lu.est_immeuble_entier AND lu.deleted_at IS NULL
                  LIMIT 1) as "locationEntier",
                o.name as owner_name, o.first_name as owner_first_name, o.type as owner_type,
                g.nom as gestionnaire_name,
                COUNT(l.id) as nb_lots,
                COUNT(CASE WHEN l.statut IN ('loue', 'occupe', 'reserve') THEN 1 END) as lots_occupes
             FROM buildings b
             -- Filtre corbeille dans la condition de jointure (pas dans le WHERE) :
             -- les immeubles sans lot actif restent listés, avec 0 lot.
             LEFT JOIN lots l ON l.building_id = b.id AND l.deleted_at IS NULL
             LEFT JOIN owners o ON b.owner_id = o.id
             LEFT JOIN users g ON b.gestionnaire_id = g.id
             WHERE b.deleted_at IS NULL ${ownerFilter}
             GROUP BY b.id, o.id, g.id
             ORDER BY b.created_at DESC
        `;

        const result = await dbClient.query(query, queryParams);

        const immeublesAvecOccupation = result.rows.map((immeuble: any) => {
            // total_lots = capacité déclarée par l'utilisateur sur l'immeuble
            // nb_lots    = COUNT(l.id), nombre de lots physiquement créés en DB
            const declaredTotal = parseInt(immeuble.total_lots) || 0;
            const createdLots   = parseInt(immeuble.nb_lots) || 0;
            const totalLots     = declaredTotal || createdLots;
            const lotsOccupes   = parseInt(immeuble.lots_occupes) || 0;
            const occupation    = totalLots > 0 ? Math.round((lotsOccupes / totalLots) * 100) : 0;

            const ownerLabel = immeuble.owner_type === 'individual'
                ? `${immeuble.owner_name} ${immeuble.owner_first_name || ''}`.trim()
                : immeuble.owner_name;

            // Aucun lot réellement créé → 'Vide', même avec une capacité déclarée
            // (sinon « Disponible » à 0/total_lots alors qu'il n'y a rien à louer).
            const etatOccupation = createdLots === 0 ? 'Vide'
                : lotsOccupes === totalLots ? 'Complet'
                : lotsOccupes > 0 ? 'En location'
                : 'Disponible';

            return {
                ...immeuble,
                modeLocation: isModeLocation(immeuble.modeLocation) ? immeuble.modeLocation : 'lots',
                publie: immeuble.publie === true,
                photosPubliques: toStringArray(immeuble.photosPubliques),
                videoPublique: immeuble.videoPublique === true,
                lotUniqueId: immeuble.lotUniqueId ?? null,
                locationEntier: formatLocationEntier(immeuble.locationEntier),
                nbLots: totalLots,
                // Nouveau champ : lots réellement créés (hors corbeille). `nbLots`
                // (capacité déclarée, repli sur les lots créés) reste inchangé pour le web.
                lotsCrees: createdLots,
                lotsOccupes,
                occupation,
                etatOccupation,
                proprietaire: ownerLabel
            };
        });

        res.status(200).json({ immeubles: immeublesAvecOccupation });
    } catch (error) {
        console.error('Erreur récupération immeubles:', error);
        res.status(500).json({ message: 'Erreur serveur lors de la récupération des immeubles.' });
    }
});

// GET /api/biens/lots : Récupérer la liste des lots
router.get('/lots', permissions.canRead('biens'), tenantGuard, async (req: AuthenticatedRequest, res: Response) => {
    const dbClient = (req as any).dbClient;

    try {
        const validOwnerIds: number[] = (req as any).validOwnerIds || [];
        const isAdmin = (req as any).userRole === 'admin';

        let ownerFilter = '';
        let queryParams: any[] = [];
        if (!isAdmin && validOwnerIds.length > 0) {
            // Périmètre via le propriétaire de l'immeuble parent (source de vérité,
            // cf. POST /lots : lots.owner_id n'en est qu'une copie). Les lots créés
            // avant ce correctif d'héritage ont lots.owner_id NULL ou divergent et
            // disparaissaient du dashboard alors que leur immeuble y figurait.
            ownerFilter = 'AND b.owner_id = ANY($1::int[])';
            queryParams = [validOwnerIds];
        } else if (!isAdmin) {
            ownerFilter = 'AND FALSE';
        }

        const query = `
            SELECT
                l.id, l.ref_lot as reference, l.type, l.building_id,
                b.nom as immeuble, b.owner_id, o.name as owner_name,
                l.etage, l.bloc, l.surface as superficie,
                -- Guillemets obligatoires : sans eux PostgreSQL renvoie l'alias en minuscules
                -- ("nbpieces"). lot.nbPieces valait alors toujours 0, et enregistrer un lot
                -- depuis le site remettait son nombre de pièces à 0.
                l.nb_pieces as "nbPieces",
                l.nb_chambres as "nbChambres", l.nb_salles_bain as "nbSallesBain", l.equipements,
                l.loyer_mensuel as loyer, l.charges_mensuelles as charges,
                l.periodicite, l.caution, l.avance, l.prix_vente, l.modalite_vente,
                l.duree_echelonnement, l.photos, l.statut, l.date_disponibilite, l.description,
                l.est_immeuble_entier as "estImmeubleEntier"
             FROM lots l
             JOIN buildings b ON l.building_id = b.id
             LEFT JOIN owners o ON b.owner_id = o.id
             WHERE l.deleted_at IS NULL AND b.deleted_at IS NULL ${ownerFilter}
             ORDER BY l.created_at DESC
        `;

        const result = await dbClient.query(query, queryParams);

        const lots = result.rows.map((lot: any) => ({
            ...lot,
            superficie: parseFloat(lot.superficie) || 0,
            loyer: parseFloat(lot.loyer) || 0,
            charges: parseFloat(lot.charges) || 0,
            caution: parseFloat(lot.caution) || 0,
            prix_vente: lot.prix_vente ? parseFloat(lot.prix_vente) : null,
            nbPieces: parseInt(lot.nbPieces) || 0,
            nbChambres: lot.nbChambres ?? null,
            nbSallesBain: lot.nbSallesBain ?? null,
            equipements: normalizeLotEquipements(lot.equipements),
            avance: parseInt(lot.avance) || 1,
            photos: lot.photos || [],
            estImmeubleEntier: lot.estImmeubleEntier === true
        }));

        res.status(200).json({ lots });
    } catch (error) {
        console.error('Erreur récupération lots:', error);
        res.status(500).json({ message: 'Erreur serveur lors de la récupération des lots.' });
    }
});

// POST /api/biens/immeubles : Créer ou mettre à jour un immeuble
router.post('/immeubles', permissions.canWrite('biens'), tenantGuard, validate(immeubleRules), async (req: AuthenticatedRequest, res: Response) => {
    const dbClient = (req as any).dbClient;
    // [PATTERN RLS] - Le vrai ownerId est récupéré de faĉon sécurisée via le Middleware !
    // Si l'utilisateur tente de fustiger req.body.owner_id, le RLS cassera lors de l'INSERT/UPDATE.
    const strictOwnerId = (req as any).resolvedOwnerId;

    const { 
        id, nom, type, adresse, ville, pays, description,
        latitude, longitude, quartier, gestionnaire_id, statut,
        photos, video_url, plan_masse_url, nombre_etages,
        total_lots, photo
    } = req.body;

    // Type d'immeuble / publication envoyés ? Sinon, chemin historique strictement inchangé
    // (mêmes requêtes, pas de transaction) : clients mobiles et anciens onglets.
    const touchesMode = IMMEUBLE_MODE_KEYS.some(k => hasKey(req.body, k));
    let plan: ModePlan | undefined;
    let inTransaction = false;
    const rollback = async () => {
        if (inTransaction) { inTransaction = false; await dbClient.query('ROLLBACK').catch(() => undefined); }
    };

    try {
        // [PATTERN RLS] - Plus de accessCheck Manuel avec owner_user ! 
        // Si l'utilisateur n'a pas les droits sur l'ID de l'immeuble, le RETURNING renvoie 0 lignes

        let saved: any;

        if (id) {
            // [SÉCURITÉ] Filtre propriétaire explicite (pas seulement la RLS) : un immeuble
            // hors périmètre (owner_id ∉ validOwnerIds) → 404, aucun UPDATE.
            const isAdmin = (req as any).userRole === 'admin';
            const currentParams: any[] = [id];
            const currentScope = scopeByOwner(req, currentParams);
            const current = await dbClient.query(
                `SELECT owner_id FROM buildings WHERE id = $1${currentScope}`,
                currentParams
            );
            if (current.rows.length === 0) {
                return res.status(404).json({ message: 'Immeuble non trouvé ou accès non autorisé.' });
            }
            // [SÉCURITÉ] Seul un admin peut réattribuer un immeuble à un autre propriétaire :
            // un owner_id résolu différent de l'actuel est refusé (pas d'écrasement silencieux).
            if (!isAdmin && strictOwnerId != null && Number(strictOwnerId) !== Number(current.rows[0].owner_id)) {
                return res.status(403).json({ message: "Vous ne pouvez pas transférer cet immeuble à un autre propriétaire." });
            }

            if (touchesMode) {
                const check = await planModeChange(dbClient, req, Number(id));
                if (check.error) return res.status(check.error.status).json({ message: check.error.message });
                plan = check.plan;
                await dbClient.query('BEGIN');
                inTransaction = true;
            }

            const updateParams: any[] = [nom, type, adresse, ville, pays, description, strictOwnerId,
                 latitude || null, longitude || null, quartier || null, gestionnaire_id || null, statut || 'actif',
                 photos ? JSON.stringify(photos) : '[]', video_url || null, plan_masse_url || null, etagesOuDefaut(nombre_etages),
                 photo || null, total_lots || 0, id];
            // Filtre répété sur l'UPDATE lui-même (défense en profondeur, atomique).
            let updateScope = scopeByOwner(req, updateParams);
            if (!isAdmin) {
                // Épingle l'owner_id lu ci-dessus : si l'immeuble a changé de propriétaire
                // entre la vérification et l'UPDATE (course), 0 ligne → 404, pas de réattribution.
                updateParams.push(current.rows[0].owner_id);
                updateScope += ` AND owner_id = $${updateParams.length}`;
            }

            // Mise à jour (le update ne procèdera que si l'immeuble cible est à lui grace à la Policy RLS)
            const result = await dbClient.query(
                `UPDATE buildings 
                 SET nom = $1, type = $2, adresse = $3, ville = $4, pays = $5, description = $6,
                     -- resolvedOwnerId peut être NULL (gestionnaire multi-propriétaires ou sans
                     -- propriétaire lié, sans owner_id dans le corps) : ne jamais écraser un
                     -- propriétaire existant par NULL. Compatible RLS (tenant_isolation_policy,
                     -- USING owner_id = get_current_owner_id(), sans WITH CHECK dédié) : la ligne
                     -- mise à jour garde l'owner_id qui l'a rendue visible à cette session.
                     owner_id = COALESCE($7, owner_id),
                     latitude = $8, longitude = $9, quartier = $10, gestionnaire_id = $11, statut = $12,
                     photos = $13, video_url = $14, plan_masse_url = $15, nombre_etages = $16,
                     photo_url = $17, total_lots = $18, updated_at = CURRENT_TIMESTAMP
                 WHERE id = $19${updateScope}
                 RETURNING *`,
                updateParams
            );

            if (result.rows.length === 0) {
                await rollback();
                return res.status(404).json({ message: 'Immeuble non trouvé ou accès non autorisé.' });
            }
            saved = result.rows[0];
        } else {
            if (touchesMode) {
                const check = await planModeChange(dbClient, req, null);
                if (check.error) return res.status(check.error.status).json({ message: check.error.message });
                plan = check.plan;
                await dbClient.query('BEGIN');
                inTransaction = true;
            }

            // Création
            const result = await dbClient.query(
                `INSERT INTO buildings (owner_id, nom, type, adresse, ville, pays, description,
                                        latitude, longitude, quartier, gestionnaire_id, statut,
                                        photos, video_url, plan_masse_url, nombre_etages, photo_url, total_lots) 
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) 
                 RETURNING *`,
                [strictOwnerId, nom, type, adresse, ville, pays, description,
                 latitude || null, longitude || null, quartier || null, gestionnaire_id || null, statut || 'actif',
                 photos ? JSON.stringify(photos) : '[]', video_url || null, plan_masse_url || null, etagesOuDefaut(nombre_etages),
                 photo || null, total_lots || 0]
            );
            saved = result.rows[0];
        }

        if (plan) {
            saved = await applyModeAndPublication(dbClient, req, saved, plan);
            await dbClient.query('COMMIT');
            inTransaction = false;
        }
        res.status(200).json(saved);
    } catch (error) {
        await rollback();
        console.error('Erreur sauvegarde immeuble:', error);
        res.status(500).json({ message: 'Erreur serveur lors de la sauvegarde.' });
    }
});

// POST /api/biens/lots : Créer ou mettre à jour un lot
router.post('/lots', permissions.canWrite('biens'), checkPropertyLimit, tenantGuard, validate(lotRules), async (req: AuthenticatedRequest, res: Response) => {
    const dbClient = (req as any).dbClient;

    const {
        id, immeuble, building_id, reference, type, etage, bloc, superficie, nbPieces, 
        loyer, charges, periodicite, caution, avance, prix_vente, modalite_vente, duree_echelonnement,
        photos, statut, date_disponibilite, description 
    } = req.body;

    let targetBuildingId = building_id;

    try {
        if (!targetBuildingId && immeuble) {
             // [PATTERN RLS] - RLS filtre naturellement les immeubles par owner. 
             // Il n'y a donc plus de risque que le nom récupère celui d'un autre proprio.
             const buildingRes = await dbClient.query(
                `SELECT id FROM buildings WHERE nom = $1 LIMIT 1`,
                [immeuble]
            );
            if (buildingRes.rows.length > 0) {
                targetBuildingId = buildingRes.rows[0].id;
            }
        }

        if (!targetBuildingId) {
             return res.status(400).json({ message: 'Immeuble invalide, introuvable ou non autorisé.' });
        }

        // [FIX RLS] owner_id d'un lot hérite toujours de son immeuble parent,
        // jamais re-résolu depuis req.resolvedOwnerId (session courante) :
        // ce dernier peut être NULL selon le mode de résolution de
        // tenantGuard (ex. gestionnaire multi-propriétaires sans owner_id
        // re-fourni dans CETTE requête précise), alors que l'immeuble, lui,
        // a déjà un owner_id fixé de façon définitive. Un client n'a aucune
        // raison de re-fournir owner_id pour créer un lot : il est déjà
        // déterminé par l'immeuble auquel il est rattaché.
        // Cette lecture sert aussi de vérification d'existence/autorisation
        // RLS sur targetBuildingId (0 ligne si l'immeuble n'existe pas ou
        // n'est pas visible pour cette session) — remplace la vérification
        // croisée manuelle qu'on ferait sans RLS.
        const buildingOwnerRes = await dbClient.query(
            `SELECT owner_id, mode_location FROM buildings WHERE id = $1`,
            [targetBuildingId]
        );
        if (buildingOwnerRes.rows.length === 0) {
            return res.status(400).json({ message: 'Immeuble invalide, introuvable ou non autorisé.' });
        }
        const inheritedOwnerId = buildingOwnerRes.rows[0].owner_id;
        const targetIsEntier = buildingOwnerRes.rows[0].mode_location === 'entier';

        // Un immeuble loué en entier n'a qu'un lot, créé par l'API (POST /immeubles).
        if (!id && targetIsEntier) {
            return res.status(400).json({
                message: "Cet immeuble est loué en entier : on ne peut pas y ajouter de lot. Modifiez l'immeuble pour le passer en location par lots.",
            });
        }
        // Mise à jour : le lot technique d'un immeuble entier reste dans son immeuble, et un
        // lot ordinaire ne peut pas être déplacé dans un immeuble entier. Contrôlé dans le
        // WHERE de l'UPDATE (atomique, sans requête supplémentaire) : 0 ligne → refus.
        const lotKindClause = targetIsEntier
            ? ' AND est_immeuble_entier AND building_id = $19'
            : ' AND NOT est_immeuble_entier';

        // Nouveaux champs présents dans la requête → ajoutés au SET ($22, $23…) ; absents → inchangés.
        const presentOptional = LOT_OPTIONAL_FIELDS.filter(f =>
            Object.prototype.hasOwnProperty.call(req.body, f.key));
        const optionalValues = presentOptional.map(f => lotOptionalValue(f.key, req.body[f.key]));
        const optionalSet = presentOptional.map((f, i) => `, ${f.column} = $${22 + i}`).join('');

        if (id) {
            const result = await dbClient.query(
                `UPDATE lots 
                 SET ref_lot = $1, type = $2, etage = $3, bloc = $4, surface = $5, nb_pieces = $6, 
                     loyer_mensuel = $7, charges_mensuelles = $8, periodicite = $9, caution = $10, avance = $11,
                     prix_vente = $12, modalite_vente = $13, duree_echelonnement = $14,
                     photos = $15, statut = $16, date_disponibilite = $17, description = $18, building_id = $19,
                     owner_id = $20, updated_at = CURRENT_TIMESTAMP${optionalSet}
                 WHERE id = $21${lotKindClause}
                 RETURNING *`,
                [reference, type, etage, bloc || null, superficie, nbPieces,
                 loyer, charges, periodicite || 'mensuel', caution || 0, avance || 1,
                 prix_vente || null, modalite_vente || null, duree_echelonnement || null,
                 photos || [], statut || 'disponible', date_disponibilite || null, description, targetBuildingId,
                 inheritedOwnerId, id, ...optionalValues]
            );

            if (result.rows.length === 0) {
                return res.status(404).json({
                    message: targetIsEntier
                        ? "Lot non trouvé, non autorisé, ou impossible à placer dans un immeuble loué en entier."
                        : 'Lot non trouvé ou non autorisé.',
                });
            }
            res.status(200).json(result.rows[0]);
        } else {
             const result = await dbClient.query(
                `INSERT INTO lots (
                    building_id, owner_id, ref_lot, type, etage, bloc, surface, nb_pieces, 
                    loyer_mensuel, charges_mensuelles, periodicite, caution, avance,
                    prix_vente, modalite_vente, duree_echelonnement,
                    photos, statut, date_disponibilite, description,
                    nb_chambres, nb_salles_bain, equipements
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)
                 RETURNING *`,
                [targetBuildingId, inheritedOwnerId, reference, type, etage, bloc || null, superficie, nbPieces,
                 loyer, charges, periodicite || 'mensuel', caution || 0, avance || 1,
                 prix_vente || null, modalite_vente || null, duree_echelonnement || null,
                 photos || [], statut || 'disponible', date_disponibilite || null, description,
                 lotOptionalValue('nbChambres', req.body.nbChambres),
                 lotOptionalValue('nbSallesBain', req.body.nbSallesBain),
                 lotOptionalValue('equipements', req.body.equipements)]
            );
            res.status(200).json(result.rows[0]);
        }

    } catch (error) {
        console.error('Erreur sauvegarde lot:', error);
        res.status(500).json({ message: 'Erreur serveur lors de la sauvegarde du lot.' });
    }
});

// DELETE /api/biens/immeubles/:id
router.delete('/immeubles/:id', permissions.canWrite('biens'), tenantGuard, validate(bienIdParam), async (req: AuthenticatedRequest, res: Response) => {
    const dbClient = (req as any).dbClient;
    const immeubleId = parseInt(req.params.id || '0', 10);

    try {
        // On ne compte que les lots actifs (non déjà en corbeille). Le lot technique d'un
        // immeuble loué en entier n'est pas un lot « à supprimer d'abord » : il suit l'immeuble.
        const lotsCheck = await dbClient.query('SELECT COUNT(*) as count FROM lots WHERE building_id = $1 AND deleted_at IS NULL AND NOT est_immeuble_entier', [immeubleId]);
        if (parseInt(lotsCheck.rows[0].count) > 0) {
            return res.status(409).json({ message: `Impossible de supprimer : ${lotsCheck.rows[0].count} lot(s) sont rattachés à cet immeuble. Supprimez-les d'abord.` });
        }

        // Immeuble entier : refus si un bail ou une réservation est en cours sur son lot.
        const enCours = await dbClient.query(
            `SELECT COUNT(*) AS n FROM leases le
               JOIN lots l ON l.id = le.lot_id
              WHERE l.building_id = $1 AND l.est_immeuble_entier AND l.deleted_at IS NULL
                AND le.deleted_at IS NULL AND le.statut IN (${placeholders(STATUTS_BAIL_EN_COURS, 2)})`,
            [immeubleId, ...STATUTS_BAIL_EN_COURS]
        );
        if (parseInt(enCours.rows[0]?.n) > 0) {
            return res.status(409).json({ message: "Impossible de supprimer : un bail ou une réservation est en cours sur cet immeuble." });
        }

        // Soft-delete : déplacé vers la corbeille (récupérable), pas de suppression définitive.
        const result = await dbClient.query(
            'UPDATE buildings SET deleted_at = NOW(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING id, nom',
            [immeubleId, req.userId]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({ message: 'Immeuble introuvable ou accès refusé.' });
        }
        // Le lot technique part à la corbeille avec l'immeuble (restauré avec lui, cf. trashRoutes).
        await dbClient.query(
            'UPDATE lots SET deleted_at = NOW(), deleted_by = $2 WHERE building_id = $1 AND est_immeuble_entier AND deleted_at IS NULL',
            [immeubleId, req.userId]
        );
        // Élément critique → alerte les administrateurs (CdC §XVII).
        NotificationService.notifyAdmins(
            'Suppression d\'un immeuble',
            `L'immeuble « ${result.rows[0].nom || ('#' + immeubleId)} » a été déplacé vers la corbeille.`
        );
        res.status(200).json({ message: 'Immeuble déplacé vers la corbeille.' });
    } catch (error) {
        console.error('Erreur suppression immeuble:', error);
        res.status(500).json({ message: 'Erreur serveur.' });
    }
});

// DELETE /api/biens/lots/:id
router.delete('/lots/:id', permissions.canWrite('biens'), tenantGuard, validate(bienIdParam), async (req: AuthenticatedRequest, res: Response) => {
    const dbClient = (req as any).dbClient;
    const lotId = parseInt(req.params.id || '0', 10);

    try {
        // Soft-delete : déplacé vers la corbeille (récupérable).
        // Le lot technique d'un immeuble entier ne se supprime pas seul (NOT est_immeuble_entier).
        const result = await dbClient.query(
            'UPDATE lots SET deleted_at = NOW(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL AND NOT est_immeuble_entier RETURNING id',
            [lotId, req.userId]
        );

        if (result.rowCount === 0) {
            const unique = await dbClient.query('SELECT est_immeuble_entier FROM lots WHERE id = $1 AND deleted_at IS NULL', [lotId]);
            if (unique.rows[0]?.est_immeuble_entier === true) {
                return res.status(409).json({
                    message: "Ce lot représente un immeuble loué en entier : supprimez l'immeuble, ou passez-le en location par lots.",
                });
            }
            return res.status(404).json({ message: 'Lot introuvable ou accès refusé.' });
        }
        res.status(200).json({ message: 'Lot déplacé vers la corbeille.' });
    } catch (error) {
        console.error('Erreur suppression lot:', error);
        res.status(500).json({ message: 'Erreur serveur.' });
    }
});

export default router;