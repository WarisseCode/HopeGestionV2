// Masquage : le modèle ne voit jamais l'identité d'un locataire ou d'un propriétaire.
//
// Principe : chaque personne (et chaque immeuble, dont le nom contient souvent celui d'une
// famille) reçoit un code stable, dérivé de son identifiant : LOC_12, PROP_3, IMM_4. Les outils
// ne transmettent que ces codes ; ils sont remplacés par les vrais noms à l'affichage.
//
// Limite connue : un nom mal orthographié ou absent de la plateforme, tapé par l'utilisateur,
// ne peut pas être reconnu et part donc tel quel.

export type TypeEntree = 'LOC' | 'PROP' | 'IMM';
export interface Entree { code: string; id: number; type: TypeEntree; libelle: string; alias: string[] }

const CODE = /\b(LOC|PROP|IMM)_(\d+)\b/g;

// Mots courants qui sont aussi des noms de famille ou de société : jamais masqués SEULS
// (« nouveau bail » ne doit pas devenir « PROP_14 bail »). Le nom complet reste masqué.
const MOTS_COURANTS = new Set((
    'nouveau nouvelle ancien bon bonne bien biens bail baux loyer loyers lot lots locataire locataires retard impaye ' +
    'impayes paiement paiements mois annee jour jours semaine immeuble maison villa studio appartement residence ' +
    'proprietaire proprietaires agence societe groupe immobilier immobiliere premier dernier deux trois quatre cinq six ' +
    'sept huit neuf dix qui que quoi quel quelle quels quelles combien comment pourquoi quand est sont pas les des une ' +
    'mes ses nos vos leur leurs pour avec sans dans sur sous entre tout tous toute toutes plus moins encore merci bonjour ' +
    'bonsoir salut oui non test grand petit rouge noir blanc vert blanche dieu jesus paix grace espoir hope janvier ' +
    'fevrier mars avril mai juin juillet aout septembre octobre novembre decembre lundi mardi mercredi jeudi vendredi ' +
    'samedi dimanche ville rue centre nord sud ouest cotonou calavi porto novo parakou monsieur madame mme'
).split(' '));

/** Minuscules sans accents, en gardant la MÊME longueur (les positions restent valables). */
const aplatir = (s: string): string =>
    Array.from(s.normalize('NFC')).map(c => {
        const base = c.normalize('NFD').charAt(0).toLowerCase();
        return base.length === c.length ? base : c;
    }).join('');

const echapper = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const propre = (s: unknown) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();

/** Alias d'une personne : nom complet dans les deux sens, puis chaque mot assez distinctif. */
const aliasPersonne = (nom: string, prenoms: string): string[] => {
    const complets = nom && prenoms ? [`${prenoms} ${nom}`, `${nom} ${prenoms}`] : [];
    const mots = [nom, ...prenoms.split(' ')].filter(m => m.length >= 3 && !MOTS_COURANTS.has(aplatir(m)));
    return [...complets, ...mots];
};

export class Annuaire {
    private readonly parCode = new Map<string, Entree>();
    private readonly parAlias = new Map<string, Set<string>>();
    private motif: RegExp | null = null;

    constructor(source: { locataires: any[]; proprietaires: any[]; immeubles: any[] }) {
        for (const t of source.locataires) {
            const nom = propre(t.nom), prenoms = propre(t.prenoms);
            this.ajouter('LOC', t.id, `${prenoms} ${nom}`.trim(), aliasPersonne(nom, prenoms));
        }
        for (const o of source.proprietaires) {
            const nom = propre(o.name), prenom = propre(o.first_name);
            // Une société n'a pas de prénom : son nom complet seulement.
            const alias = prenom || o.type === 'individual' ? aliasPersonne(nom, prenom) : [];
            this.ajouter('PROP', o.id, `${prenom} ${nom}`.trim(), [nom, ...alias]);
        }
        for (const b of source.immeubles) this.ajouter('IMM', b.id, propre(b.nom), [propre(b.nom)]);

        const alias = [...this.parAlias.keys()].sort((a, b) => b.length - a.length); // le plus long d'abord
        if (alias.length) {
            this.motif = new RegExp(`(?<![\\p{L}\\d_])(?:${alias.map(echapper).join('|')})(?![\\p{L}\\d_])`, 'gu');
        }
    }

    private ajouter(type: TypeEntree, id: unknown, libelle: string, alias: string[]): void {
        const num = Number(id);
        if (!Number.isInteger(num) || !libelle) return;
        const code = `${type}_${num}`;
        if (this.parCode.has(code)) return; // déjà connu par une source plus complète
        this.parCode.set(code, { code, id: num, type, libelle, alias });
        for (const a of alias) {
            const cle = aplatir(a);
            if (cle.length < 3 || MOTS_COURANTS.has(cle)) continue;
            if (!this.parAlias.has(cle)) this.parAlias.set(cle, new Set());
            this.parAlias.get(cle)!.add(code);
        }
    }

    trouver(code: string): Entree | undefined { return this.parCode.get(String(code).trim().toUpperCase()); }

    /** Texte libre → texte envoyable au modèle. */
    masquer(texte: string): string {
        let sortie = String(texte ?? '').normalize('NFC')
            .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
            // 8 chiffres et plus = téléphone, sauf date (2026-12-05) et montant (« 15 000 000 », « … FCFA »).
            .replace(/(?:\+|\b)\d(?:[ .\-]?\d){7,}\b(?!\s*(?:f\b|fcfa|xof|francs?))/gi, trouve =>
                /^\d{4}-\d{2}-\d{2}/.test(trouve) || /^\d{1,3}(?:[ .]\d{3})+$/.test(trouve) ? trouve : '[téléphone]');
        if (this.motif) {
            const plat = aplatir(sortie);
            let resultat = '', fin = 0;
            for (const m of plat.matchAll(this.motif)) {
                const codes = [...(this.parAlias.get(m[0]) || [])];
                const remplacement = codes.length === 1 ? codes[0]
                    // Deux « Kossi » : le modèle reçoit les candidats et peut demander lequel.
                    : codes.length <= 5 ? `(${codes.join(' ou ')})`
                    : `[nom porté par ${codes.length} personnes]`;
                resultat += sortie.slice(fin, m.index) + remplacement;
                fin = m.index! + m[0].length;
            }
            sortie = resultat + sortie.slice(fin);
        }
        return sortie;
    }

    /** Codes → vrais noms, pour l'affichage. */
    demasquer(texte: string): string {
        return texte.replace(CODE, code => this.parCode.get(code)?.libelle ?? code);
    }

    /** Codes cités qui n'existent pas chez cet utilisateur : inventés par le modèle. */
    codesInconnus(texte: string): string[] {
        return [...texte.matchAll(CODE)].map(m => m[0]).filter(c => !this.parCode.has(c));
    }
}
