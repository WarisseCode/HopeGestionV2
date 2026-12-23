// Vérificateur : une réponse n'est affichée que si chaque chiffre qu'elle cite existe dans les
// résultats des outils. Un modèle, surtout gratuit, peut inventer ou recalculer un montant.
//
// Ce qu'il ne détecte PAS : un vrai montant attribué au mauvais locataire. D'où les cartes,
// construites par le code et affichées sous chaque réponse.

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MOIS_MOTIF = 'janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[ûu]t|septembre|octobre|novembre|d[ée]cembre';
const sansAccent = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const numMois = (nom: string) => MOIS.findIndex(m => sansAccent(m) === sansAccent(nom)) + 1;

// « un » et « deux » sont trop courants hors comptage (« l'un des deux ») pour être contrôlés.
const NOMBRES_EN_LETTRES: Record<string, number> = {
    trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, treize: 13,
    quatorze: 14, quinze: 15, seize: 16, vingt: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60,
};

interface Extraits { nombres: number[]; jours: string[]; mois: string[] }

/** Sépare les dates des nombres : sans cela, « décembre » (12) autoriserait « 12 locataires ». */
export function extraire(texteBrut: string): Extraits {
    const jours: string[] = [], mois: string[] = [], nombres: number[] = [];
    let t = texteBrut.normalize('NFC').replace(/[\u00a0\u202f\u2009]/g, ' ')
        .replace(/\b(?:LOC|PROP|IMM)_\d+\b/g, ' ');
    const jour = (j: string, m: number) => jours.push(`${Number(j)}/${m}`);

    t = t.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_, a, m, j) => { jour(j, Number(m)); mois.push(`${Number(m)}/${a}`); return ' '; });
    t = t.replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, (_, j, m, a) => { jour(j, Number(m)); mois.push(`${Number(m)}/${a}`); return ' '; });
    t = t.replace(new RegExp(`\\b(\\d{1,2})(?:er)? (${MOIS_MOTIF})(?: (\\d{4}))?(?![\\p{L}])`, 'giu'), (_, j, m, a) => {
        jour(j, numMois(m)); if (a) mois.push(`${numMois(m)}/${a}`); return ' ';
    });
    t = t.replace(new RegExp(`(?<![\\p{L}])(${MOIS_MOTIF}) (\\d{4})\\b`, 'giu'), (_, m, a) => { mois.push(`${numMois(m)}/${a}`); return ' '; });
    t = t.replace(/^\s*\d{1,2}[.)]\s/gm, ' '); // numéros d'une liste

    // Un chiffre collé à une lettre est une référence (« lot A12 »), pas une quantité.
    for (const m of t.matchAll(/(?<![\p{L}\d])\d{1,3}(?:[ .,]\d{3})+(?!\d)(?:,\d{1,2})?|(?<![\p{L}\d])\d+(?:[.,]\d+)?/gu)) {
        const brut = m[0];
        const groupe = /^\d{1,3}(?:[ .,]\d{3})+(?:,\d{1,2})?$/.test(brut);
        nombres.push(groupe
            ? Number(brut.replace(/,(\d{1,2})$/, '#$1').replace(/[ .,]/g, '').replace('#', '.'))
            : Number(brut.replace(',', '.')));
    }
    for (const m of t.toLowerCase().matchAll(/\p{L}+/gu)) {
        const v = NOMBRES_EN_LETTRES[m[0]];
        if (v) nombres.push(v);
    }
    return { nombres, jours, mois };
}

export class Preuves {
    private readonly nombres = new Set<number>();
    private readonly jours = new Set<string>();
    private readonly mois = new Set<string>();

    /** Résultat d'un outil (ou réponse antérieure déjà vérifiée) : tout y est citable. */
    ajouter(texte: string): void {
        const e = extraire(texte);
        e.nombres.forEach(n => this.nombres.add(n));
        e.jours.forEach(j => this.jours.add(j));
        e.mois.forEach(m => this.mois.add(m));
    }

    /**
     * Question de l'utilisateur : on peut reprendre « 60 jours » ou une date, mais PAS un gros
     * montant. Sinon, affirmer « il doit 500 000 » suffirait à le faire confirmer.
     */
    ajouterQuestion(texte: string): void {
        const e = extraire(texte);
        e.nombres.filter(n => n < 1000).forEach(n => this.nombres.add(n));
        e.jours.forEach(j => this.jours.add(j));
        e.mois.forEach(m => this.mois.add(m));
    }

    ajouterAujourdhui(d: Date): void {
        this.jours.add(`${d.getDate()}/${d.getMonth() + 1}`);
        this.mois.add(`${d.getMonth() + 1}/${d.getFullYear()}`);
        for (const a of [d.getFullYear() - 1, d.getFullYear(), d.getFullYear() + 1]) this.nombres.add(a);
    }

    /** Chiffres et dates de la réponse que rien ne justifie. */
    injustifies(reponse: string): string[] {
        const e = extraire(reponse);
        return [
            ...e.nombres.filter(n => !this.nombres.has(n)).map(String),
            ...e.jours.filter(j => !this.jours.has(j)),
            ...e.mois.filter(m => !this.mois.has(m)),
        ];
    }
}
