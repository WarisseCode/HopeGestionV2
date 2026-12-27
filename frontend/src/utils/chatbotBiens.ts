// Compréhension des messages du chatbot public (T-155).
//
// Des règles, pas d'IA : gratuit, immédiat, et le texte du visiteur ne quitte pas son navigateur.
// Le chatbot ne montre que des biens reçus de l'API publique et rappelle toujours les critères
// qu'il a compris : une erreur de lecture se voit et se corrige d'une phrase.
import { formatPrice, photosDAbord, type PublicProperty } from './biensPublics';
import { correspondRecherche, simplifier } from './rechercheBiens';

export interface Criteres {
  type?: string;
  ville?: string;
  /** Quartier, rue, repère : cherché dans toute la fiche */
  lieu?: string;
  min?: number;
  max?: number;
  chambres?: number;
  pieces?: number;
  /** Équipements et autres mots présents dans au moins une fiche */
  mots?: string;
  moinsCher?: boolean;
}

export interface Bouton { label: string; envoi?: string; lien?: string; criteres?: Criteres }
export interface Reponse { texte: string; boutons?: Bouton[]; biens?: PublicProperty[]; criteres: Criteres }

type Alias = [nom: string, ...formes: string[]];

const TYPES: Alias[] = [
  ['Appartement', 'appartement', 'appart', 'apartement', 'appartment'],
  ['Studio', 'studio'], ['Villa', 'villa'], ['Maison', 'maison'], ['Duplex', 'duplex'],
  ['Chambre', 'chambre'], ['Immeuble', 'immeuble', 'batiment'],
  ['Boutique', 'boutique', 'magasin', 'local commercial'], ['Bureau', 'bureau', 'bureaux'],
  ['Dépôt', 'depot', 'entrepot', 'hangar'], ['Terrain', 'terrain', 'parcelle'],
];
// Reconnues même sans bien sur place, pour répondre « aucun bien à Parakou » et non « pas compris »
const VILLES: Alias[] = [
  ['Abomey-Calavi', 'abomey calavi', 'calavi'], ['Abomey', 'abomey'], ['Cotonou', 'cotonou'],
  ['Porto-Novo', 'porto novo'], ['Sèmè-Kpodji', 'seme kpodji', 'seme podji', 'seme'], ['Ouidah', 'ouidah'],
  ['Parakou', 'parakou'], ['Bohicon', 'bohicon'], ['Lokossa', 'lokossa'], ['Natitingou', 'natitingou'],
  ['Djougou', 'djougou'], ['Kandi', 'kandi'], ['Allada', 'allada'], ['Grand-Popo', 'grand popo'],
];

const MOTS_COURANTS = new Set((
  'avec sans pour dans sous chez vers mais donc cette votre notre vous nous elle elles ils sont etre suis avoir avez avons ' +
  'aussi tres bien biens moi quelque quelques chose autre autres encore plutot juste seulement environ alors comme quand ' +
  'cherche cherchons chercher recherche rechercher trouver trouve trouvez voudrais voudrait veux veut souhaite souhaiterais ' +
  'aimerais besoin montre montrez montrer voir afficher affiche donne donnez louer location loue loyer loyers prendre ' +
  'logement logements habitation propriete immobilier disponible disponibles libre libres liste offre offres annonce annonces ' +
  'quartier quartiers ville villes zone endroit coin cote pres proche partir plus moins maximum minimum budget prix cout ' +
  'mois mensuel mille million francs fcfa environ autour entre jusqu jusque bonjour bonsoir salut merci svp plait ' +
  'chambre chambres piece pieces salon petit petite grand grande beau belle tout tous toute toutes quel quelle quels quelles ' +
  'combien comment pourquoi est-ce avez-vous benin famille personne personnes cher chers pas peux peut pouvez puis faire ' +
  'dites reserver reservation visiter visite contacter contact appeler joindre agence agences caution avance urgent urgence maintenant actuellement lieu meme leurs mon mes ton une des les'
).split(/\s+/));

const NOMBRES: Record<string, number> = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6 };
const normal = (s: string) => ` ${simplifier(s).replace(/[^a-z0-9]+/g, ' ').trim()} `;
const majuscule = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Une seule lettre en trop, en moins ou changée (« cotonu », « appartemant ») */
function presque(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1);
}

/** Cherche un nom connu dans un texte normalisé ; renvoie aussi le texte sans ce nom. */
function reperer(texte: string, liste: Alias[], tolerant = false): { nom?: string; reste: string } {
  // Formes longues d'abord : « abomey calavi » ne doit pas être lu « Abomey »
  const formes = liste.flatMap(([nom, ...f]) => f.map(forme => ({ nom, forme }))).sort((a, b) => b.forme.length - a.forme.length);
  for (const { nom, forme } of formes) {
    const m = texte.match(new RegExp(` ${forme}[sx]? `));
    if (m) return { nom, reste: texte.replace(m[0], ' ') };
  }
  if (tolerant) {
    // Mots longs seulement : « ville » est à une lettre de « villa »
    for (const mot of texte.split(' ')) {
      const f = mot.length >= 6 && !MOTS_COURANTS.has(mot) ? formes.find(x => x.forme.length >= 7 && presque(mot.replace(/s$/, ''), x.forme)) : undefined;
      if (f) return { nom: f.nom, reste: texte.replace(` ${mot} `, ' ') };
    }
  }
  return { reste: texte };
}

const avecCatalogue = (connus: Alias[], valeurs: string[]): Alias[] => [
  ...connus,
  ...[...new Set(valeurs)].filter(v => v && !reperer(normal(v), connus).nom).map((v): Alias => [v, normal(v).trim()]).filter(a => a[1]),
];
const nomCommun = (valeur: string, connus: Alias[]) => reperer(normal(valeur), connus).nom ?? valeur;
export const villeDe = (b: PublicProperty) => (b.ville ? nomCommun(b.ville, VILLES) : '');
export const typeDe = (b: PublicProperty) => nomCommun(b.type, TYPES);

// ── Budget ───────────────────────────────────────────────────────────────────

const MONTANT = String.raw`(\d{1,3}(?:[ .\u00a0\u202f]\d{3})+(?!\d)|\d+(?:[.,]\d+)?)\s*(millions?|mille|k)?(?![a-z0-9²])\s*(?:f?cfa|francs?(?: cfa)?|f)?(?![a-z0-9²])`;
const UNITES: Record<string, number> = { mille: 1e3, k: 1e3, million: 1e6, millions: 1e6 };

const valeur = (nombre: string, unite?: string): number => {
  const groupes = /^\d{1,3}([ .\u00a0\u202f]\d{3})+$/.test(nombre);
  return Number(groupes ? nombre.replace(/\D/g, '') : nombre.replace(',', '.')) * (unite ? UNITES[unite] : 1);
};
// Un loyer : écarte « 3 » (étage, chambres) comme les numéros de téléphone
const plausible = (n: number) => n >= 1000 && n <= 50_000_000;

function lireBudget(texte: string): { min?: number; max?: number; reste: string } {
  const plage = texte.match(new RegExp(String.raw`${MONTANT}\s*(?:et|a|-)\s*${MONTANT}`));
  if (plage) {
    const max = valeur(plage[3], plage[4]);
    let min = valeur(plage[1], plage[2]);
    if (min < 1000 && !plage[2] && plage[4]) min = valeur(plage[1], plage[4]); // « entre 50 et 80 mille »
    if (plausible(min) && plausible(max)) return { min: Math.min(min, max), max: Math.max(min, max), reste: texte.replace(plage[0], ' ') };
  }
  for (const m of texte.matchAll(new RegExp(MONTANT, 'g'))) {
    const n = valeur(m[1], m[2]);
    const avant = texte.slice(0, m.index), apres = texte.slice(m.index + m[0].length);
    if (!plausible(n) || /^\s*(m2|m²|metres?|chambres?|pieces?)/.test(apres)) continue;
    const reste = `${avant} ${apres}`;
    const plancher = (/(plus de|a partir de|au moins|superieure? a|minimum|min)\s*(de )?$/.test(avant) && !/pas plus de\s*$/.test(avant))
      || /^\s*(minimum|min\b|et plus|ou plus)/.test(apres);
    return plancher ? { min: n, reste } : { max: n, reste };
  }
  return { reste: texte };
}

// ── Lecture d'un message ─────────────────────────────────────────────────────

/** Critères trouvés dans CE message, et mots restés incompris. */
export function analyser(message: string, biens: PublicProperty[]): { criteres: Criteres; inconnus: string[] } {
  const c: Criteres = {};
  let t = simplifier(message).replace(/[’']/g, ' ');

  // « F3 », « T3 » : 3 pièces. Avant les montants, qui liraient le chiffre.
  t = t.replace(/\b[ft] ?([1-9])\b(?!\d)/, (_, n) => { c.pieces = Number(n); return ' '; });
  const nombre = String.raw`(\d{1,2}|${Object.keys(NOMBRES).join('|')})`;
  t = t.replace(new RegExp(String.raw`\b${nombre} ?pieces?\b`), (_, n) => { c.pieces = NOMBRES[n] ?? Number(n); return ' '; });
  // Au Bénin, « une chambre salon » est un logement d'une chambre avec salon, pas une chambre seule
  t = t.replace(new RegExp(String.raw`\b(?:${nombre} )?chambres?[ ,+-]*(?:et |avec )?(?:un )?salon\b`), (_, n) => { c.chambres = n ? NOMBRES[n] ?? Number(n) : 1; return ' '; });
  t = t.replace(new RegExp(String.raw`\b(\d{1,2}|deux|trois|quatre|cinq|six) ?chambres?\b`), (_, n) => { c.chambres = NOMBRES[n] ?? Number(n); return ' '; });

  const budget = lireBudget(t);
  if (budget.min) c.min = budget.min;
  if (budget.max) c.max = budget.max;
  t = budget.reste;
  t = t.replace(/\b(pas (trop )?chere?s?|moins chere?s?|petit (prix|budget)|abordables?|economiques?)\b/, () => { c.moinsCher = true; return ' '; });

  const type = reperer(normal(t), avecCatalogue(TYPES, biens.map(b => b.type)), true);
  c.type = type.nom;
  // Quartiers avant villes : un quartier « Calavi Centre » contient un nom de ville
  const quartiers = [...new Set(biens.map(b => b.quartier))].filter(q => normal(q).trim().length > 2).map((q): Alias => [q, normal(q).trim()]);
  const connusVilles = avecCatalogue(VILLES, biens.map(b => b.ville));
  const quartier = reperer(type.reste, quartiers.filter(q => !connusVilles.some(v => v.slice(1).includes(q[1]))));
  const ville = reperer(quartier.reste, connusVilles, true);
  c.lieu = quartier.nom;
  c.ville = ville.nom;

  let reste = ville.reste;
  if (!c.lieu && !c.ville) {
    // « à Zogbo » : lieu que l'on ne connaît pas, à chercher tel quel dans les fiches
    for (const m of reste.matchAll(/ (?:a|au|vers|quartier|pres de|cote de) (?=([a-z]{4,}) )/g)) {
      if (MOTS_COURANTS.has(m[1])) continue;
      c.lieu = majuscule(m[1]);
      reste = reste.replace(` ${m[1]} `, ' ');
      break;
    }
  }
  const mots = reste.split(' ').filter(m => m.length > 3 && !/\d/.test(m) && !MOTS_COURANTS.has(m));
  const trouves = mots.filter(m => biens.some(b => correspondRecherche(b, m)));
  if (trouves.length) c.mots = trouves.join(' ');

  (Object.keys(c) as (keyof Criteres)[]).forEach(k => c[k] === undefined && delete c[k]);
  return { criteres: c, inconnus: mots.filter(m => !trouves.includes(m)) };
}

/** Un message suivant précise la recherche en cours (« et à Calavi ? »). */
export function fusionner(avant: Criteres, nouveau: Criteres): Criteres {
  // Type ET lieu : c'est une nouvelle demande complète. Garder l'ancien budget cacherait des biens.
  if (nouveau.type && (nouveau.ville || nouveau.lieu)) return nouveau;
  const c = { ...avant, ...nouveau };
  // Un nouveau lieu ou un nouveau budget remplace l'ancien en entier
  if (nouveau.ville && !nouveau.lieu) delete c.lieu;
  if (nouveau.lieu && !nouveau.ville) delete c.ville;
  if (nouveau.max && !nouveau.min) delete c.min;
  if (nouveau.min && !nouveau.max) delete c.max;
  return c;
}

export function filtrer(biens: PublicProperty[], c: Criteres): PublicProperty[] {
  const r = photosDAbord(biens.filter(b => {
    const type = typeDe(b);
    if (c.type && type !== c.type && !(c.type === 'Maison' && type === 'Villa')) return false;
    if (c.ville && villeDe(b) !== c.ville) return false;
    if (c.lieu && !correspondRecherche(b, c.lieu)) return false;
    // Prix « sur demande » (0) : on ne peut pas dire qu'il entre dans le budget
    if (c.max && !(b.loyer > 0 && b.loyer <= c.max)) return false;
    if (c.min && b.loyer < c.min) return false;
    if (c.chambres && (b.chambres ?? 0) < c.chambres) return false;
    if (c.pieces && b.pieces < c.pieces) return false;
    return !c.mots || correspondRecherche(b, c.mots);
  }));
  return c.moinsCher ? r.sort((a, b) => (a.loyer || Infinity) - (b.loyer || Infinity)) : r;
}

// ── Réponses ─────────────────────────────────────────────────────────────────

const fcfa = (n: number) => `${formatPrice(n)} FCFA`;
const nb = (n: number, mot = 'bien') => `${n} ${mot}${n > 1 ? 's' : ''}`;

export function resume(c: Criteres): string {
  return [
    c.type, c.ville, c.lieu,
    c.chambres && `${nb(c.chambres, 'chambre')} ou plus`,
    c.pieces && `${nb(c.pieces, 'pièce')} ou plus`,
    c.min && c.max ? `de ${formatPrice(c.min)} à ${fcfa(c.max)}` : c.max ? `${fcfa(c.max)} maximum` : c.min && `à partir de ${fcfa(c.min)}`,
    c.mots && `«\u00a0${c.mots}\u00a0»`,
  ].filter(Boolean).join(', ');
}

function compter(valeurs: string[]): [string, number][] {
  const n = new Map<string, number>();
  valeurs.filter(Boolean).forEach(v => n.set(v, (n.get(v) ?? 0) + 1));
  return [...n].sort((a, b) => b[1] - a[1]).slice(0, 6);
}
const choixTypes = (biens: PublicProperty[], c: Criteres = {}): Bouton[] =>
  compter(filtrer(biens, c).map(typeDe)).map(([type, n]) => ({ label: `${type} (${n})`, criteres: { ...c, type } }));
const choixVilles = (biens: PublicProperty[], c: Criteres = {}): Bouton[] =>
  compter(filtrer(biens, c).map(villeDe)).map(([ville, n]) => ({ label: `${ville} (${n})`, criteres: { ...c, ville } }));
function choixBudgets(biens: PublicProperty[], c: Criteres = {}): Bouton[] {
  const prix = filtrer(biens, c).map(b => b.loyer).filter(p => p > 0);
  // Seulement les paliers utiles : ni vides, ni identiques à « tous les prix »
  return [50_000, 100_000, 200_000, 500_000, 1_000_000]
    .map(max => ({ max, n: prix.filter(p => p <= max).length }))
    .filter((p, i, l) => p.n > 0 && p.n < prix.length && p.n !== l[i - 1]?.n)
    .map(({ max, n }) => ({ label: `${fcfa(max)} max (${n})`, criteres: { ...c, max } }));
}

const TOUT: Bouton = { label: 'Voir tous les biens', lien: '/biens-disponibles' };

export function chercher(biens: PublicProperty[], c: Criteres, note = ''): Reponse {
  const trouves = filtrer(biens, c);
  const desc = resume(c);
  if (trouves.length) {
    const boutons: Bouton[] = [];
    if (trouves.length > 3) {
      if (!c.ville && !c.lieu && choixVilles(biens, c).length > 1) boutons.push({ label: 'Choisir une ville', envoi: 'Dans quelles villes ?' });
      if (!c.max && !c.min && choixBudgets(biens, c).length) boutons.push({ label: 'Fixer un budget', envoi: 'Quels sont les prix ?' });
    }
    if (desc) boutons.push({ label: 'Nouvelle recherche', criteres: {} });
    return {
      texte: `${desc ? `${nb(trouves.length)} pour : ${desc}.` : `${nb(trouves.length)} ${trouves.length > 1 ? 'disponibles' : 'disponible'} en ce moment.`}${note}`,
      biens: trouves, boutons, criteres: c,
    };
  }
  // Rien : proposer ce que donnerait l'abandon d'UN critère, seulement si cela donne un résultat
  const sans = (label: string, ...cles: (keyof Criteres)[]): Bouton[] => {
    if (!cles.some(k => c[k])) return [];
    const criteres = { ...c };
    cles.forEach(k => delete criteres[k]);
    const n = resume(criteres) ? filtrer(biens, criteres).length : 0;
    return n ? [{ label: `${label} (${n})`, criteres }] : [];
  };
  const pistes = [
    ...sans('Sans limite de prix', 'min', 'max'), ...sans('Tous les lieux', 'ville', 'lieu'),
    ...sans('Tous les types', 'type'), ...sans('Sans nombre de pièces', 'chambres', 'pieces'), ...sans(`Sans «\u00a0${c.mots}\u00a0»`, 'mots'),
  ];
  return {
    texte: `Aucun bien pour : ${desc}.${note}\n${pistes.length ? 'En changeant un seul critère, il y en a :' : 'Voici ce qui est disponible :'}`,
    // Même sans un critère, rien : repartir de ce qui existe
    boutons: [...(pistes.length ? pistes : choixTypes(biens).slice(0, 4)), TOUT, { label: 'Nouvelle recherche', criteres: {} }], criteres: c,
  };
}

export function accueil(biens: PublicProperty[]): Reponse {
  return biens.length
    ? { texte: 'Que cherchez-vous ? Choisissez un type de bien, ou écrivez par exemple «\u00a0appartement à Cotonou, 100 000 maximum\u00a0».', boutons: choixTypes(biens), criteres: {} }
    : { texte: "Aucun bien n'est disponible en ce moment. Revenez bientôt : la liste change souvent.", criteres: {} };
}

export function repondre(message: string, avant: Criteres, biens: PublicProperty[]): Reponse {
  const t = normal(message);
  const { criteres, inconnus } = analyser(message, biens);
  const precis = Object.keys(criteres).some(k => k !== 'type' && k !== 'mots');
  const garder = (texte: string, boutons?: Bouton[], liste?: PublicProperty[]): Reponse => ({ texte, boutons, biens: liste, criteres: avant });

  // Questions générales. « Je veux réserver un studio à Cotonou » reste une recherche : lieu précis.
  if (!precis) {
    if (/ (gestionnaire|agence immobiliere|mes locataires|mes biens|abonnement|inscrire|inscription|creer un compte|mettre en location|publier) /.test(t))
      return garder('HopeGestion aide aussi les propriétaires et les agences à gérer leurs biens et à les publier ici.', [
        { label: 'Découvrir', lien: '/fonctionnalites/gestionnaire' }, { label: 'Créer un compte', lien: '/signup' }]);
    if (biens.length) {
      const retenus = filtrer(biens, avant);
      const actuels = retenus.length ? retenus : photosDAbord(biens);
      if (/ (contact|contacter|contacts|appeler|joindre|telephone|numero|agence|agences|whatsapp|visite|visiter|parler) /.test(t))
        return garder("Chaque bien a sa propre agence. Touchez «\u00a0Contacter\u00a0» sous un bien pour l'appeler ou lui écrire sur WhatsApp, par exemple pour une visite.", undefined, actuels);
      if (/ (reserver|reservation|reservations|reserve) /.test(t))
        return garder("Touchez «\u00a0Réserver\u00a0» sous un bien et remplissez la demande. Elle est transmise à l'agence, qui vous répond.", [{ label: 'Conditions', lien: '/conditions-reservation' }], actuels);
      if (/ (caution|cautions|avance|avances|frais|garantie) /.test(t))
        return garder("La caution et l'avance dépendent du bien. Ouvrez sa fiche : elles y sont affichées quand l'agence les a indiquées.", undefined, actuels);
      // Critères en cours, sans celui sur lequel porte la question ; tout si rien n'y répond
      const base = (...sans: (keyof Criteres)[]): Criteres => {
        const c = fusionner(avant, criteres);
        sans.forEach(k => delete c[k]);
        return filtrer(biens, c).length ? c : {};
      };
      if (/ (prix|loyer|loyers|budget|cout|coutent|coute|tarif|tarifs|combien) /.test(t)) {
        const c = base('min', 'max');
        const prix = filtrer(biens, c).map(b => b.loyer).filter(p => p > 0);
        const [bas, haut] = [Math.min(...prix), Math.max(...prix)];
        if (prix.length) {
          const pour = resume(c) ? ` (${resume(c)})` : '';
          return { criteres: c, boutons: choixBudgets(biens, c),
            texte: bas === haut ? `Loyer mensuel${pour} : ${fcfa(bas)}.` : `Loyers mensuels${pour} : de ${formatPrice(bas)} à ${fcfa(haut)}. Quel est votre budget ?` };
        }
      }
      if (/ (quartier|quartiers|ville|villes|localisation|zone|zones|ou) /.test(t)) {
        const c = base('ville', 'lieu');
        const villes = choixVilles(biens, c);
        if (villes.length) return { texte: `Villes où il y a des biens disponibles${resume(c) ? ` (${resume(c)})` : ''} :`, boutons: villes, criteres: c };
      }
    }
  }

  if (!biens.length) return accueil(biens);
  if (Object.keys(criteres).length) {
    const note = inconnus.length ? `\nJe n'ai pas tenu compte de : ${inconnus.slice(0, 3).join(', ')}.` : '';
    return chercher(biens, fusionner(avant, criteres), note);
  }
  if (/ (tout|tous|toute|toutes|liste|disponible|disponibles|biens) /.test(t)) return chercher(biens, {});
  if (/ (merci|super|parfait) /.test(t)) return garder("Avec plaisir. N'hésitez pas si vous cherchez autre chose.");
  if (/ (cherche|chercher|recherche|louer|logement|logements|location|bonjour|bonsoir|salut|bonne|aide|aider) /.test(t)) return { ...accueil(biens), criteres: avant };
  return garder("Je n'ai pas compris. Je peux chercher un bien par type, ville, quartier ou budget. Par exemple «\u00a0studio à Calavi, 60 000 maximum\u00a0».", [
    ...choixTypes(biens).slice(0, 3), { label: 'Les villes', envoi: 'Dans quelles villes ?' }, { label: 'Les prix', envoi: 'Quels sont les prix ?' }, TOUT]);
}
