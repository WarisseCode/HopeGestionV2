// backend/utils/reservationPublique.ts
//
// Règles de la réservation en ligne (visiteur sans compte), partagées par la fiche publique
// (publicRoutes) et la demande de réservation (reservationRoutes).

/**
 * Condition SQL « ce lot est proposé au public » (alias attendus : l = lots, b = buildings).
 * Même règle que la liste GET /api/public/lots : sans elle, un lien direct permettait de voir
 * et de réserver un bien occupé, supprimé ou non publié.
 */
export const LOT_PROPOSE_AU_PUBLIC = `
    LOWER(l.statut) IN ('libre', 'vacant', 'disponible')
    AND l.deleted_at IS NULL AND b.deleted_at IS NULL
    AND ((NOT l.est_immeuble_entier AND b.mode_location = 'lots')
      OR (l.est_immeuble_entier AND b.mode_location = 'entier' AND b.publie))`;

/**
 * Numéro au format international (+2290197000000), ou null s'il est inutilisable.
 * Le gestionnaire rappelle par WhatsApp, dont les liens exigent l'indicatif du pays.
 * Sans indicatif, on suppose le Bénin ; les anciens numéros à 8 chiffres reçoivent le « 01 »
 * ajouté par la numérotation à 10 chiffres.
 */
export function normaliserTelephone(saisie: unknown): string | null {
    let n = String(saisie ?? '').replace(/[\s.\-()/]/g, '').replace(/^00/, '+');
    if (!/^\+?\d+$/.test(n)) return null;
    if (!n.startsWith('+')) {
        if (/^\d{8}$/.test(n) || /^01\d{8}$/.test(n)) n = `+229${n}`;
        else if (/^229(\d{8}|01\d{8})$/.test(n)) n = `+${n}`;
        else return null; // autre pays sans indicatif : impossible à deviner
    }
    if (n.startsWith('+229')) {
        const local = n.slice(4);
        if (/^\d{8}$/.test(local)) return `+22901${local}`;
        return /^01\d{8}$/.test(local) ? n : null;
    }
    return /^\+[1-9]\d{7,14}$/.test(n) ? n : null;
}

/**
 * Fin du numéro servant à reconnaître un client déjà enregistré, quel que soit le format saisi
 * (« 97 00 00 00 », « 0197000000 », « +229… »). Au Bénin, les 8 derniers chiffres sont ceux
 * de l'ancien numéro : ils ne changent pas. Ailleurs, on compare le numéro complet.
 */
export function finTelephone(normalise: string): string {
    return normalise.startsWith('+229') ? normalise.slice(-8) : normalise.slice(1);
}

/** Date du jour au Bénin (AAAA-MM-JJ) : le serveur est en UTC, une heure de moins. */
export function aujourdhuiBenin(maintenant: Date = new Date()): string {
    return new Date(maintenant.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** Date d'entrée acceptable : une vraie date, d'aujourd'hui à un an. */
export function dateEntreeValide(valeur: string, maintenant: Date = new Date()): boolean {
    const jour = String(valeur).slice(0, 10);
    const min = aujourdhuiBenin(maintenant);
    const max = `${Number(min.slice(0, 4)) + 1}${min.slice(4)}`;
    return /^\d{4}-\d{2}-\d{2}$/.test(jour) && jour >= min && jour <= max;
}
