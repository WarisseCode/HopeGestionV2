// backend/routes/publicRoutes.ts
// Public routes accessible without authentication
import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import pool from '../db/database';
import { getMaintenanceStatus, emergencyDisableMaintenance } from '../middleware/maintenanceMiddleware';
import { formatBienPublic, pagePartage } from '../utils/bienPublic';
import { LOT_PROPOSE_AU_PUBLIC, normaliserTelephone } from '../utils/reservationPublique';

const router = Router();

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
                l.caution,
                l.avance,
                TO_CHAR(l.date_disponibilite, 'YYYY-MM-DD') as date_disponibilite,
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
                l.caution,
                l.avance,
                TO_CHAR(l.date_disponibilite, 'YYYY-MM-DD') as date_disponibilite,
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
        
        const formattedLots = lotsResult.rows.map(l => formatBienPublic(l, false));
        const formattedBuildings = buildingsResult.rows.map(b => formatBienPublic(b, true));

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

type Db = { query: (sql: string, params?: any[]) => Promise<{ rows: any[] }> };

// Un bien proposé au public, au même format que dans la liste ; null s'il ne l'est plus.
// Sert la fiche et le lien de partage.
async function lireBienPublic(client: Db, id: number, parImmeuble = false) {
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
            l.caution,
            l.avance,
            TO_CHAR(l.date_disponibilite, 'YYYY-MM-DD') as date_disponibilite,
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
            b.longitude
        FROM lots l
        JOIN buildings b ON l.building_id = b.id
        WHERE ${parImmeuble ? 'b.id = $1 AND l.est_immeuble_entier' : 'l.id = $1'} AND ${LOT_PROPOSE_AU_PUBLIC}
        LIMIT 1
    `, [id]);
    const lot = result.rows[0];
    if (!lot) return null;
    // Lot technique d'un immeuble entier : présenté comme l'immeuble (nom, description,
    // photos cochées par le gestionnaire, vidéo si cochée).
    if (lot.est_immeuble_entier !== true) return { ...formatBienPublic(lot, false), statut: lot.statut };
    return {
        ...formatBienPublic({
            ...lot,
            titre: lot.immeuble_nom,
            type: lot.building_type,
            description: lot.building_description || lot.description,
            photos: lot.building_photos,
        }, true),
        statut: lot.statut,
    };
}

// GET /api/public/lots/:id - Fiche d'un bien (page du bien et page de réservation)
router.get('/lots/:id', async (req: Request, res: Response) => {
    // Ancien lien « b-<immeuble> » : valable seulement pour un immeuble loué en entier, dont on
    // sert le lot technique (même contenu que la page publique, réservation possible).
    const [, prefixe, numero] = (req.params.id || '').match(/^(b-)?(\d{1,9})$/) || [];
    if (!numero) return res.status(400).json({ message: 'ID invalide' });
    const client = await pool.connect();
    try {
        await client.query("SELECT set_config('app.current_owner_id', '-1', true)");
        const bien = await lireBienPublic(client, parseInt(numero, 10), !!prefixe);
        if (!bien) return res.status(404).json({ message: "Ce bien n'est plus disponible" });
        // Le nom du propriétaire n'est pas renvoyé : donnée personnelle, route ouverte à tous.
        res.json(bien);
    } catch (error) {
        console.error('Error fetching public lot:', error);
        res.status(500).json({ message: 'Erreur serveur' });
    } finally {
        client.release();
    }
});

// GET /api/public/bien/:id - Lien partagé d'un bien.
// WhatsApp et Facebook n'exécutent pas le JavaScript du site : sur la page elle-même ils ne
// verraient que « Hope Gestion Immobilière ». Cette adresse leur donne titre, prix et photo, puis
// envoie le visiteur sur la page du bien. Sous /api, elle passe par nginx sans rien y changer.
router.get('/bien/:id', async (req: Request, res: Response) => {
    const id = req.params.id || '';
    const site = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');
    if (!/^\d{1,9}$/.test(id)) return res.redirect(302, `${site}/biens-disponibles`);
    let bien: Awaited<ReturnType<typeof lireBienPublic>> = null;
    try {
        const client = await pool.connect();
        try {
            await client.query("SELECT set_config('app.current_owner_id', '-1', true)");
            bien = await lireBienPublic(client, parseInt(id, 10));
        } finally {
            client.release();
        }
    } catch (error) {
        // Panne : le visiteur est quand même envoyé sur la page, qui propose de réessayer
        console.error('Error building share page:', error);
    }
    // Les robots d'aperçu restent sur cette page : certains suivraient la redirection et
    // perdraient le titre et la photo.
    const robot = /bot|crawl|spider|whatsapp|facebookexternalhit|facebot|telegram|slack|discord|linkedin|skype|preview/i
        .test(String(req.headers['user-agent'] || ''));
    res.set('Cache-Control', 'no-store').type('html').send(pagePartage(site, id, bien, !robot));
});

// Numéro affiché au clic sur « Contacter » : volontairement absent de la liste des biens, et
// limité par connexion, pour qu'un robot ne puisse pas aspirer les numéros de toutes les agences.
const contactLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 40, // beaucoup d'abonnés mobiles partagent la même adresse IP
    message: { message: 'Trop de demandes depuis cette connexion. Réessayez dans une heure.' },
    standardHeaders: true,
    legacyHeaders: false,
});

// GET /api/public/lots/:id/contact - Numéro de l'agence qui gère un bien proposé au public.
// Il n'existe pas de table « agence » : son numéro est celui du compte du gestionnaire lié au
// propriétaire du bien (jamais celui du propriétaire, donnée privée). Le compte principal passe
// avant ses collaborateurs (comptes créés par un autre gestionnaire, voir utils/templateAgency.ts).
router.get('/lots/:id/contact', contactLimiter, async (req: Request, res: Response) => {
    const id = req.params.id || '';
    if (!/^\d{1,9}$/.test(id)) return res.status(400).json({ message: 'ID invalide' });
    const client = await pool.connect();
    try {
        await client.query("SELECT set_config('app.current_owner_id', '-1', true)");
        const bien = await client.query(
            `SELECT b.owner_id FROM lots l JOIN buildings b ON l.building_id = b.id
              WHERE l.id = $1 AND ${LOT_PROPOSE_AU_PUBLIC}`,
            [parseInt(id, 10)]
        );
        if (!bien.rows[0]) return res.status(404).json({ message: "Ce bien n'est plus disponible" });

        const comptes = await client.query(
            `SELECT u.telephone
               FROM owner_user ou
               JOIN users u ON u.id = ou.user_id
               LEFT JOIN users c ON c.id = u.created_by
              WHERE ou.owner_id = $1 AND ou.is_active = TRUE
                AND u.role = 'gestionnaire' AND LOWER(u.statut) = 'actif'
                AND COALESCE(u.is_guest, FALSE) = FALSE
              ORDER BY (u.created_by IS NOT NULL AND c.role IS DISTINCT FROM 'admin'), ou.id`,
            [bien.rows[0].owner_id]
        );
        // Premier numéro utilisable : un compte Google incomplet a « google_… » à la place.
        const telephone = comptes.rows.map(r => normaliserTelephone(r.telephone)).find(Boolean) ?? null;
        res.json({ telephone });
    } catch (error) {
        console.error('Error fetching public contact:', error);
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
