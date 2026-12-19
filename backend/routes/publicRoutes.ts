// backend/routes/publicRoutes.ts
// Public routes accessible without authentication
import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import pool from '../db/database';
import { getMaintenanceStatus, emergencyDisableMaintenance } from '../middleware/maintenanceMiddleware';
import { lotEquipementLabels } from '../utils/lotEquipements';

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

        // 1. Récupérer les lots libres de tous les immeubles non inactifs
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
            ORDER BY l.id DESC
        `);

        // 2. Récupérer les immeubles actifs ou libres (entiers à louer/visiter)
        // surface = somme des surfaces des lots libres ; loyer = loyer minimum non nul
        const buildingsResult = await client.query(`
            SELECT
                b.id,
                b.nom as titre,
                b.type,
                b.description,
                COALESCE(SUM(l.surface), 0) as surface,
                COALESCE(MIN(CASE WHEN l.loyer_mensuel > 0 THEN l.loyer_mensuel END), 0) as loyer_mensuel,
                b.total_lots as nb_pieces,
                'entier' as etage,
                b.statut,
                b.photos,
                b.nom as immeuble_nom,
                b.adresse as immeuble_adresse,
                b.ville,
                b.quartier,
                b.latitude,
                b.longitude
            FROM buildings b
            -- Corbeille : mêmes filtres que GET /api/biens/immeubles (dashboard) —
            -- lots supprimés exclus dans la jointure (agrégats surface/loyer),
            -- immeubles supprimés exclus par la clause de filtre ci-dessous.
            LEFT JOIN lots l ON l.building_id = b.id
                AND LOWER(l.statut) IN ('libre', 'vacant', 'disponible')
                AND l.deleted_at IS NULL
            WHERE b.deleted_at IS NULL
            GROUP BY b.id, b.nom, b.type, b.description, b.total_lots,
                     b.statut, b.photos, b.adresse, b.ville, b.quartier,
                     b.latitude, b.longitude
            ORDER BY b.id DESC
        `);
        
        // Transform lots data to match frontend expectations
        const formatItem = (item: any, isBuilding: boolean = false) => {
            let photos: string[] = [];
            if (item.photos && item.photos.length > 0) {
                photos = Array.isArray(item.photos) ? item.photos : [item.photos];
            }
            // Pas de photo -> null (même convention que immeuble.photo côté dashboard) :
            // le frontend affiche alors un visuel neutre, jamais une photo générique.
            const imageUrl: string | null = photos[0] || null;

            const typeLabel = item.type || (isBuilding ? 'Immeuble' : 'Appartement');
            const location = item.quartier ? `à ${item.quartier}` : (item.ville ? `à ${item.ville}` : '');
            
            const titre = isBuilding 
                ? (item.titre || `${typeLabel} ${location}`) 
                : (item.description && item.description.length > 10 ? `${typeLabel} ${location}` : `${typeLabel} ${item.surface ? `${item.surface}m²` : ''} ${location}`);

            // Équipements : uniquement ceux cochés par le gestionnaire (lots.equipements).
            // Ils étaient auparavant déduits du type de bien, donc affichés sans être vrais.
            // Un immeuble entier n'a pas d'équipements propres : liste vide.
            const amenities = lotEquipementLabels(item.equipements);

            return {
                id: isBuilding ? `b-${item.id}` : item.id, // Prevent duplicate IDs between lots and buildings in React lists
                originalId: item.id,
                isBuilding,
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

        const isBuilding = id.startsWith('b-');
        const dbId = isBuilding ? parseInt(id.replace('b-', '')) : parseInt(id);

        if (isNaN(dbId)) {
            return res.status(400).json({ message: 'ID invalide' });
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
                l.etage,
                l.statut,
                l.photos,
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
        let imageUrl: string | null = null;
        if (lot.photos && lot.photos.length > 0) {
            const photos = Array.isArray(lot.photos) ? lot.photos : [lot.photos];
            if (photos[0]) imageUrl = photos[0];
        }

        res.json({
            id: lot.id,
            ref_lot: lot.ref_lot,
            type: lot.type || 'Appartement',
            description: lot.description || `${lot.type} de ${lot.surface}m²`,
            surface: lot.surface || 0,
            loyer: lot.loyer_mensuel || 0,
            pieces: lot.nb_pieces || 0,
            chambres: lot.nb_chambres ?? null,
            sallesBain: lot.nb_salles_bain ?? null,
            amenities: lotEquipementLabels(lot.equipements),
            ville: lot.ville || '',
            quartier: lot.quartier || '',
            adresse: lot.immeuble_adresse || '',
            immeuble: lot.immeuble_nom,
            latitude: toCoordinate(lot.latitude),
            longitude: toCoordinate(lot.longitude),
            image: imageUrl,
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
