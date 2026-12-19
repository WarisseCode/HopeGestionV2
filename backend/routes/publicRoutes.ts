// backend/routes/publicRoutes.ts
// Public routes accessible without authentication
import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import pool from '../db/database';
import { getMaintenanceStatus, emergencyDisableMaintenance } from '../middleware/maintenanceMiddleware';
import { lotEquipementLabels } from '../utils/lotEquipements';
import { sanitizePhotosPubliques, toStringArray, detailLabels } from '../utils/immeubleMode';

const router = Router();

// Coordonnée GPS ou null si absente/illisible. 0 est gardé (parseFloat(x) || défaut l'écartait).
const toCoordinate = (value: unknown): number | null => {
    if (value === null || value === undefined || value === '') return null;
    const n = parseFloat(String(value));
    return Number.isFinite(n) ? n : null;
};

// GET /api/public/lots - Get all available lots AND buildings for public display
router.get('/lots', async (req: Request, res: Response) => {
    // Utiliser un client dédié pour définir le contexte RLS sentinel (-1 = aucun owner réel).
    // Les policies PERMISSIVE public_read_libre_lots / public_read_actif_buildings autorisent
    // la lecture publique des données libres/actives sans exposer les données privées.
    const client = await pool.connect();
    try {
        await client.query("SELECT set_config('app.current_owner_id', '-1', true)");

        // Page publique (migration 070) : ce sont les LOTS qui sont mis en avant.
        // Un immeuble n'apparaît que s'il est loué en entier ET publié par le gestionnaire,
        // avec les photos / la vidéo qu'il a cochées.

        // 1. Lots libres des immeubles loués par lots
        const lotsResult = await client.query(`
            SELECT
                l.id,
                l.ref_lot,
                l.type,
                l.description,
                l.surface,
                l.loyer_mensuel,
                l.nb_pieces,
                l.nb_chambres,
                l.nb_salles_bain,
                l.equipements,
                l.details_supplementaires,
                l.etage,
                l.statut,
                l.photos,
                b.nom as immeuble_nom,
                b.adresse as immeuble_adresse,
                b.ville,
                b.quartier,
                b.latitude,
                b.longitude
            FROM lots l
            JOIN buildings b ON l.building_id = b.id
            WHERE LOWER(l.statut) IN ('libre', 'vacant', 'disponible')
              -- Corbeille : mêmes filtres que GET /api/biens/lots (dashboard).
              AND l.deleted_at IS NULL AND b.deleted_at IS NULL
              -- Le lot technique d'un immeuble entier est présenté comme l'immeuble (point 2).
              AND NOT l.est_immeuble_entier AND b.mode_location = 'lots'
            ORDER BY l.id DESC
        `);

        // 2. Immeubles loués en entier, publiés, dont le lot technique est libre.
        // Loyer, surface, pièces, équipements : ceux du lot technique (renseignés dans sa fiche).
        // id = id du lot technique : une réservation depuis la page publique crée donc un vrai
        // bail sur ce lot (avant, une réservation d'immeuble n'était rattachée à aucun lot).
        const buildingsResult = await client.query(`
            SELECT
                l.id,
                l.ref_lot,
                b.id as building_id,
                b.nom as titre,
                b.type,
                COALESCE(NULLIF(b.description, ''), l.description) as description,
                l.surface,
                l.loyer_mensuel,
                l.nb_pieces,
                l.nb_chambres,
                l.nb_salles_bain,
                l.equipements,
                l.details_supplementaires,
                'entier' as etage,
                l.statut,
                b.photos,
                b.photos_publiques,
                b.video_url,
                b.video_publique,
                b.nom as immeuble_nom,
                b.adresse as immeuble_adresse,
                b.ville,
                b.quartier,
                b.latitude,
                b.longitude
            FROM buildings b
            JOIN lots l ON l.building_id = b.id
                AND l.est_immeuble_entier
                AND l.deleted_at IS NULL
            WHERE b.deleted_at IS NULL
              AND b.mode_location = 'entier'
              AND b.publie
              AND LOWER(l.statut) IN ('libre', 'vacant', 'disponible')
            ORDER BY b.id DESC
        `);
        
        // Transform lots data to match frontend expectations
        const formatItem = (item: any, isBuilding: boolean = false) => {
            // Immeuble entier : uniquement les photos cochées par le gestionnaire (et encore
            // présentes dans sa galerie). Lot : ses photos.
            const photos: string[] = isBuilding
                ? sanitizePhotosPubliques(item.photos_publiques, item.photos)
                : toStringArray(item.photos);
            // Pas de photo -> null (même convention que immeuble.photo côté dashboard) :
            // le frontend affiche alors un visuel neutre, jamais une photo générique.
            const imageUrl: string | null = photos[0] || null;

            const typeLabel = item.type || (isBuilding ? 'Immeuble' : 'Appartement');
            const location = item.quartier ? `à ${item.quartier}` : (item.ville ? `à ${item.ville}` : '');
            
            const titre = isBuilding 
                ? (item.titre || `${typeLabel} ${location}`) 
                // Surface « 0.00 » (chaîne non vide, donc vraie) : pas de « 0.00m² » dans le titre.
                : [typeLabel,
                   !(item.description && item.description.length > 10) && Number(item.surface) > 0 ? `${item.surface}m²` : '',
                   location].filter(Boolean).join(' ');

            // Équipements : uniquement ceux cochés par le gestionnaire (lots.equipements).
            // Ils étaient auparavant déduits du type de bien, donc affichés sans être vrais.
            // Immeuble entier : ceux de son lot technique, saisis dans le formulaire de l'immeuble.
            // + détails libres ajoutés par le gestionnaire (« Garage : 2 places »), migration 071.
            const amenities = [...lotEquipementLabels(item.equipements), ...detailLabels(item.details_supplementaires)];

            return {
                id: item.id,
                originalId: item.id,
                isBuilding,
                buildingId: isBuilding ? item.building_id : undefined,
                ref_lot: item.ref_lot || `B-${item.id}`,
                type: typeLabel,
                titre: titre.replace(/\s+/g, ' ').trim(),
                // Description de secours : uniquement les morceaux renseignés
                // (évite « de 0m² » et un « situé » sans lieu quand ville/quartier sont vides).
                description: item.description || [
                    typeLabel,
                    isBuilding ? 'entier' : (Number(item.surface) > 0 ? `de ${item.surface}m²` : ''),
                    location ? `situé ${location}` : '',
                ].filter(Boolean).join(' '),
                surface: item.surface || 0,
                loyer: item.loyer_mensuel || 0,
                pieces: item.nb_pieces || 0,
                // null = non renseigné (le frontend n'affiche alors rien, ou « N/C »).
                // Avant : toujours 0, affiché « 0 Chambres » / « 0 SDB » dans la fiche.
                chambres: item.nb_chambres ?? null,
                sallesBain: item.nb_salles_bain ?? null,
                etage: item.etage,
                // Pas de ville ni de coordonnées par défaut : l'ancien repli « Abidjan »
                // (et ses coordonnées GPS) plaçait un bien béninois en Côte d'Ivoire.
                ville: item.ville || '',
                quartier: item.quartier || '',
                adresse: item.immeuble_adresse || '',
                immeuble: item.immeuble_nom,
                latitude: toCoordinate(item.latitude),
                longitude: toCoordinate(item.longitude),
                image: imageUrl,
                photos,
                // Vidéo de l'immeuble seulement si le gestionnaire l'a cochée.
                video: isBuilding && item.video_publique && item.video_url ? item.video_url : null,
                disponible: true,
                amenities
            };
        };

        const formattedLots = lotsResult.rows.map(l => formatItem(l, false));
        const formattedBuildings = buildingsResult.rows.map(b => formatItem(b, true));

        // Combiner les deux listes
        const allItems = [...formattedBuildings, ...formattedLots];

        res.json(allItems);
    } catch (error) {
        console.error('Error fetching public lots:', error);
        res.status(500).json({ message: 'Erreur serveur' });
    } finally {
        client.release();
    }
});

// GET /api/public/lots/:id - Get single lot details for reservation page
router.get('/lots/:id', async (req: Request, res: Response) => {
    const client = await pool.connect();
    try {
        await client.query("SELECT set_config('app.current_owner_id', '-1', true)");

        const id = req.params.id || '';

        if (!id) {
            return res.status(400).json({ message: 'ID requis' });
        }

        let isBuilding = id.startsWith('b-');
        let dbId = isBuilding ? parseInt(id.replace('b-', '')) : parseInt(id);

        if (isNaN(dbId)) {
            return res.status(400).json({ message: 'ID invalide' });
        }

        // Ancien lien « b-<immeuble> » : si l'immeuble est loué en entier, on sert la fiche
        // de son lot technique (même contenu que la page publique, réservation possible).
        if (isBuilding) {
            const unique = await client.query(
                `SELECT l.id FROM lots l JOIN buildings b ON b.id = l.building_id
                  WHERE b.id = $1 AND b.mode_location = 'entier' AND l.est_immeuble_entier AND l.deleted_at IS NULL
                  LIMIT 1`,
                [dbId]
            );
            if (unique.rows[0]?.id) {
                isBuilding = false;
                dbId = unique.rows[0].id;
            }
        }

        if (isBuilding) {
            const buildingResult = await client.query(`
                SELECT b.*, o.name as proprietaire_nom
                FROM buildings b
                LEFT JOIN owners o ON b.owner_id = o.id
                WHERE b.id = $1
            `, [dbId]);

            if (buildingResult.rows.length === 0) {
                return res.status(404).json({ message: 'Immeuble introuvable' });
            }

            const building = buildingResult.rows[0];
            let imageUrl: string | null = null;
            if (building.photos && building.photos.length > 0) {
                const photos = Array.isArray(building.photos) ? building.photos : [building.photos];
                if (photos[0]) imageUrl = photos[0];
            }

            return res.json({
                id: `b-${building.id}`,
                ref_lot: `B-${building.id}`,
                type: building.type || 'Immeuble',
                description: building.nom || building.description || 'Immeuble complet',
                surface: 0,
                loyer: 0,
                // Ville/coordonnées vides si non renseignées (plus de repli sur Abidjan).
                ville: building.ville || '',
                quartier: building.quartier || '',
                adresse: building.adresse || '',
                immeuble: building.nom,
                latitude: toCoordinate(building.latitude),
                longitude: toCoordinate(building.longitude),
                image: imageUrl,
                statut: building.statut,
                proprietaire: building.proprietaire_nom
            });
        }

        // --- LOT EXISTANT ---
        const result = await client.query(`
            SELECT
                l.id,
                l.ref_lot,
                l.type,
                l.description,
                l.surface,
                l.loyer_mensuel,
                l.nb_pieces,
                l.nb_chambres,
                l.nb_salles_bain,
                l.equipements,
                l.details_supplementaires,
                l.etage,
                l.statut,
                l.photos,
                l.est_immeuble_entier,
                b.id as building_id,
                b.type as building_type,
                b.description as building_description,
                b.photos as building_photos,
                b.photos_publiques,
                b.video_url,
                b.video_publique,
                b.nom as immeuble_nom,
                b.adresse as immeuble_adresse,
                b.ville,
                b.quartier,
                b.latitude,
                b.longitude,
                o.name as proprietaire_nom
            FROM lots l
            JOIN buildings b ON l.building_id = b.id
            LEFT JOIN owners o ON b.owner_id = o.id
            WHERE l.id = $1
        `, [dbId]);

        if (result.rows.length === 0) {
            return res.status(404).json({ message: 'Lot introuvable' });
        }

        const lot = result.rows[0];
        // Lot technique d'un immeuble entier : présenté comme l'immeuble (nom, description,
        // photos cochées par le gestionnaire, vidéo si cochée).
        const entier = lot.est_immeuble_entier === true;
        const photos: string[] = entier
            ? sanitizePhotosPubliques(lot.photos_publiques, lot.building_photos)
            : toStringArray(lot.photos);
        const imageUrl: string | null = photos[0] || null;

        res.json({
            id: lot.id,
            ref_lot: lot.ref_lot,
            isBuilding: entier,
            buildingId: entier ? lot.building_id : undefined,
            titre: entier ? lot.immeuble_nom : undefined,
            type: (entier ? lot.building_type : lot.type) || 'Appartement',
            description: (entier ? lot.building_description || lot.description : lot.description)
                || [lot.type, Number(lot.surface) > 0 ? `de ${lot.surface}m²` : ''].filter(Boolean).join(' '),
            surface: lot.surface || 0,
            loyer: lot.loyer_mensuel || 0,
            pieces: lot.nb_pieces || 0,
            chambres: lot.nb_chambres ?? null,
            sallesBain: lot.nb_salles_bain ?? null,
            amenities: [...lotEquipementLabels(lot.equipements), ...detailLabels(lot.details_supplementaires)],
            ville: lot.ville || '',
            quartier: lot.quartier || '',
            adresse: lot.immeuble_adresse || '',
            immeuble: lot.immeuble_nom,
            latitude: toCoordinate(lot.latitude),
            longitude: toCoordinate(lot.longitude),
            image: imageUrl,
            photos,
            video: entier && lot.video_publique && lot.video_url ? lot.video_url : null,
            statut: lot.statut,
            proprietaire: lot.proprietaire_nom
        });
    } catch (error) {
        console.error('Error fetching public lot:', error);
        res.status(500).json({ message: 'Erreur serveur' });
    } finally {
        client.release();
    }
});

// GET /api/public/maintenance/status - Statut de maintenance (enabled, message, scheduledAt)
router.get('/maintenance/status', getMaintenanceStatus);

// POST /api/public/maintenance/emergency-disable - Désactiver la maintenance via token de secours
// Rate-limit strict : 5 tentatives par heure par IP
const emergencyRateLimit = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 heure
    max: 5,
    message: { message: 'Trop de tentatives. Réessayez dans 1 heure.' },
    standardHeaders: true,
    legacyHeaders: false,
});
router.post('/maintenance/emergency-disable', emergencyRateLimit, emergencyDisableMaintenance);

export default router;
