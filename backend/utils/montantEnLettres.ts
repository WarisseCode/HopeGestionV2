// Montant en toutes lettres, comme sur un reçu papier : 88 725 → « quatre-vingt-huit mille sept cent vingt-cinq ».
const UNITES = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze',
    'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
const DIZAINES = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante', 'quatre-vingt', 'quatre-vingt'];

function sousCent(n: number): string {
    if (n < 20) return UNITES[n]!;
    const d = Math.floor(n / 10);
    // 70 et 90 se comptent sur la dizaine d'avant : soixante-dix, quatre-vingt-dix.
    const reste = d === 7 || d === 9 ? n - (d - 1) * 10 : n % 10;
    if (reste === 0) return DIZAINES[d]!;
    return `${DIZAINES[d]}${(reste === 1 || reste === 11) && d < 8 ? ' et ' : '-'}${UNITES[reste]}`;
}

/** `final` : « vingt » et « cent » prennent un s s'ils terminent le nombre (deux cents, mais deux cent mille). */
function sousMille(n: number, final: boolean): string {
    const c = Math.floor(n / 100), r = n % 100, mots: string[] = [];
    if (c) mots.push(c === 1 ? 'cent' : `${UNITES[c]} cent${r === 0 && final ? 's' : ''}`);
    if (r) mots.push(r === 80 && final ? 'quatre-vingts' : sousCent(r));
    return mots.join(' ');
}

export function nombreEnLettres(valeur: number): string {
    const n = Math.round(valeur);
    if (!Number.isFinite(n) || n < 0 || n >= 1e12) return '';
    if (n === 0) return UNITES[0]!;
    const milliards = Math.floor(n / 1e9), millions = Math.floor(n / 1e6) % 1000, milliers = Math.floor(n / 1000) % 1000, reste = n % 1000;
    const mots: string[] = [];
    if (milliards) mots.push(`${sousMille(milliards, true)} milliard${milliards > 1 ? 's' : ''}`);
    if (millions) mots.push(`${sousMille(millions, true)} million${millions > 1 ? 's' : ''}`);
    if (milliers) mots.push(milliers === 1 ? 'mille' : `${sousMille(milliers, false)} mille`);
    if (reste) mots.push(sousMille(reste, true));
    return mots.join(' ');
}

/** « Deux millions de francs CFA » : « de » seulement après un million ou un milliard rond. */
export function francsEnLettres(valeur: number): string {
    const mots = nombreEnLettres(valeur);
    if (!mots) return '';
    const n = Math.round(valeur);
    return `${mots[0]!.toUpperCase()}${mots.slice(1)} ${n >= 1e6 && n % 1e6 === 0 ? 'de ' : ''}franc${n > 1 ? 's' : ''} CFA`;
}
