// backend/utils/bienPublic.ts
//
// Présentation d'un bien au public : même format pour la liste, la fiche et le lien de partage.

import { lotEquipementLabels } from './lotEquipements';
import { sanitizePhotosPubliques, toStringArray, detailLabels } from './immeubleMode';

// Coordonnée GPS ou null si absente/illisible. 0 est gardé (parseFloat(x) || défaut l'écartait).
const toCoordinate = (value: unknown): number | null => {
    if (value === null || value === undefined || value === '') return null;
    const n = parseFloat(String(value));
    return Number.isFinite(n) ? n : null;
};

// « 50.00 » (numeric PostgreSQL) → « 50 », « 62.50 » → « 62,5 »
const formatSurface = (surface: unknown): string => String(Number(surface)).replace('.', ',');

export function formatBienPublic(item: any, isBuilding = false) {
    // Immeuble entier : uniquement les photos cochées par le gestionnaire (et encore
    // présentes dans sa galerie). Lot : ses photos.
    const photos: string[] = isBuilding
        ? sanitizePhotosPubliques(item.photos_publiques, item.photos)
        : toStringArray(item.photos);
    const typeLabel: string = item.type || (isBuilding ? 'Immeuble' : 'Appartement');
    const location = item.quartier ? `à ${item.quartier}` : (item.ville ? `à ${item.ville}` : '');
    const titre: string = isBuilding
        ? (item.titre || `${typeLabel} ${location}`)
        // Surface « 0.00 » (chaîne non vide, donc vraie) : pas de « 0.00m² » dans le titre.
        : [typeLabel,
           !(item.description && item.description.length > 10) && Number(item.surface) > 0 ? `${formatSurface(item.surface)} m²` : '',
           location].filter(Boolean).join(' ');

    const caution = Number(item.caution) || 0;
    const avance = Number(item.avance) || 0;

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
            isBuilding ? 'entier' : (Number(item.surface) > 0 ? `de ${formatSurface(item.surface)} m²` : ''),
            location ? `situé ${location}` : '',
        ].filter(Boolean).join(' '),
        surface: item.surface || 0,
        loyer: item.loyer_mensuel || 0,
        // null = non renseigné : la page n'affiche alors rien.
        caution: caution > 0 ? caution : null,
        // La base met « 1 mois » par défaut. Le formulaire d'un lot montre cette valeur au
        // gestionnaire, pas celui d'un immeuble entier : on ne l'annonce donc pas à sa place.
        avance: avance > 0 && !(isBuilding && avance === 1 && caution <= 0) ? avance : null,
        // AAAA-MM-JJ ; null = libre tout de suite
        disponibleLe: item.date_disponibilite || null,
        pieces: item.nb_pieces || 0,
        // null = non renseigné. Avant : toujours 0, affiché « 0 Chambres » / « 0 SDB ».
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
        // Pas de photo -> null : le frontend affiche un visuel neutre, jamais une photo générique.
        image: photos[0] || null,
        photos,
        // Vidéo de l'immeuble seulement si le gestionnaire l'a cochée.
        video: isBuilding && item.video_publique && item.video_url ? item.video_url as string : null,
        disponible: true,
        // Équipements cochés par le gestionnaire + détails libres (« Garage : 2 places »).
        amenities: [...lotEquipementLabels(item.equipements), ...detailLabels(item.details_supplementaires)],
    };
}

type BienPublic = ReturnType<typeof formatBienPublic>;

// Titre et description sont saisis librement par les gestionnaires : jamais insérés tels quels.
const echapper = (texte: string): string =>
    texte.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Petite page HTML lue par WhatsApp, Facebook, etc. ; un visiteur est aussitôt envoyé sur le bien. */
export function pagePartage(site: string, id: string, bien: BienPublic | null, rediriger: boolean): string {
    const page = `${site}/biens-disponibles/${id}`;
    const loyer = Math.round(Number(bien?.loyer) || 0);
    const titre = !bien
        ? 'Biens à louer sur HopeGestion'
        : bien.titre + (loyer > 0 ? ` – ${loyer.toLocaleString('fr-FR').replace(/\s/g, ' ')} FCFA/mois` : '');
    const description = !bien ? 'Consultez les biens disponibles à la location.' : [
        [bien.quartier, bien.ville].filter(Boolean).join(', '),
        Number(bien.surface) > 0 ? `${formatSurface(bien.surface)} m²` : '',
        bien.pieces > 0 ? `${bien.pieces} pièce${bien.pieces > 1 ? 's' : ''}` : '',
        String(bien.description).replace(/\s+/g, ' ').slice(0, 160),
    ].filter(Boolean).join(' · ');
    // WhatsApp exige une adresse complète ; les photos sont stockées en « /uploads/… »
    let image = `${site}/logo_bg.png`;
    try { if (bien?.image) image = new URL(bien.image, `${site}/`).href; } catch { /* photo illisible : logo */ }
    const t = echapper(titre), d = echapper(description), p = echapper(page);
    return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t}</title>
<meta name="description" content="${d}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="HopeGestion">
<meta property="og:title" content="${t}">
<meta property="og:description" content="${d}">
<meta property="og:image" content="${echapper(image)}">
<meta property="og:url" content="${echapper(`${site}/api/public/bien/${id}`)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="${p}">
${rediriger ? `<meta http-equiv="refresh" content="0;url=${p}">\n` : ''}</head>
<body><p><a href="${p}">Voir ce bien sur HopeGestion</a></p></body></html>`;
}
