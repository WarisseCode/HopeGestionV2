// Outils de l'agent : lecture seule (une relance est une sélection proposée, jamais un envoi). Le modèle choisit l'outil, le code fait le travail.
//
// Chaque outil appelle les routes existantes de l'API AVEC LE JETON DE L'UTILISATEUR : droits
// (permission_matrix) et cloisonnement par propriétaire (tenantGuard) sont donc ceux des écrans.
// Il renvoie deux choses :
//  - `donnees` : ce que voit le modèle (codes LOC_12 à la place des noms, totaux déjà calculés) ;
//  - `carte`   : ce que voit l'utilisateur, avec les vrais noms, sans passer par le modèle.
import { Annuaire, Entree } from './masquage';
import type { DefinitionOutil } from './gateway';
import { prefinancementRestant } from '../../utils/loyersDuMois';

export interface LigneCarte { titre: string; detail?: string; valeur?: string; ton?: 'alerte' | 'ok' | 'neutre'; lien?: string }
export interface Carte {
    titre: string; resume?: { label: string; valeur: string }[]; lignes: LigneCarte[]; autres?: number; lien?: string;
    /** Texte du lien ; « Ouvrir la page » par défaut. */
    action?: string;
}
export interface ResultatOutil { donnees: Record<string, unknown>; carte?: Carte }

export interface Contexte {
    /** GET sur l'API avec le jeton de l'utilisateur. Lève une ErreurApi si refusé. */
    api: (chemin: string) => Promise<any>;
    annuaire: Annuaire;
    maintenant: Date;
}
export class ErreurApi extends Error { constructor(readonly statut: number) { super(`API ${statut}`); } }

interface Outil extends DefinitionOutil { executer: (ctx: Contexte, args: Record<string, unknown>) => Promise<ResultatOutil> }

const MAX_LIGNES = 15;
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

const nombre = (v: unknown): number => { const n = parseFloat(String(v ?? '')); return Number.isFinite(n) ? n : 0; };
export const fcfa = (n: number): string => `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} FCFA`;
const deux = (n: number) => String(n).padStart(2, '0');
const jourLocal = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const dateFr = (d: Date) => `${deux(d.getDate())}/${deux(d.getMonth() + 1)}/${d.getFullYear()}`;
const dateIso = (d: Date) => `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;
/** Colonne DATE : pg la lit à minuit LOCAL, l'API l'envoie en UTC. On revient au jour local. */
const lireDate = (v: unknown): Date | null => {
    if (!v) return null;
    const d = new Date(String(v));
    return Number.isNaN(d.getTime()) ? null : jourLocal(d);
};
const joursEntre = (a: Date, b: Date) => Math.round((jourLocal(b).getTime() - jourLocal(a).getTime()) / 86_400_000);
// Même règle que utils/loyersDuMois.ts (tableau de bord, alertes) : à modifier ensemble.
const estEnCours = (bail: any) => ['actif', 'signe'].includes(bail.statut) && bail.type_contrat !== 'vente' && bail.type_contrat !== 'reservation';
const lienBail = (id: number) => `/dashboard/locations/${id}`;

/** Mois demandé, ou mois en cours. Refuse une valeur absurde plutôt que de la corriger en silence. */
function periode(ctx: Contexte, args: Record<string, unknown>): { mois: number; annee: number; debut: Date; fin: Date; nom: string } {
    const mois = args.mois == null ? ctx.maintenant.getMonth() + 1 : Number(args.mois);
    const annee = args.annee == null ? ctx.maintenant.getFullYear() : Number(args.annee);
    if (!Number.isInteger(mois) || mois < 1 || mois > 12 || !Number.isInteger(annee) || annee < 2000 || annee > 2100) {
        throw new ErreurArgument('mois doit être entre 1 et 12, et annee sur 4 chiffres.');
    }
    return { mois, annee, debut: new Date(annee, mois - 1, 1), fin: new Date(annee, mois, 0), nom: `${MOIS[mois - 1]} ${annee}` };
}
export class ErreurArgument extends Error {}

function trouver(ctx: Contexte, valeur: unknown, type: 'LOC' | 'PROP'): Entree {
    const e = ctx.annuaire.trouver(String(valeur ?? ''));
    if (!e || e.type !== type) {
        throw new ErreurArgument(`Code ${type}_… attendu et connu. Demande à l'utilisateur de préciser le nom complet.`);
    }
    return e;
}

const PARAMS_PERIODE = {
    mois: { type: 'integer', description: 'Mois de 1 à 12. Absent = mois en cours.' },
    annee: { type: 'integer', description: 'Année sur 4 chiffres. Absente = année en cours.' },
};
/**
 * Un paramètre facultatif accepte aussi `null` : le modèle l'envoie parfois au lieu de l'omettre, et
 * le fournisseur (Groq) refuse alors toute la demande (400) avant qu'elle nous revienne.
 */
const schema = (properties: Record<string, any> = {}, required: string[] = []) => ({
    type: 'object', required,
    properties: Object.fromEntries(Object.entries(properties).map(([nom, p]) => [nom, required.includes(nom) ? p
        : { ...p, type: [p.type, 'null'], ...(p.enum ? { enum: [...p.enum, null] } : {}) }])),
});

// ── Situation des loyers d'un mois ────────────────────────────────────────────

export interface LoyerBail {
    bail: any; attendu: number; paye: number; /** Soldé par le préfinancement du bail. */ prefinance: number; reste: number; echeance: Date;
    etat: 'payé' | 'partiel' | 'en retard' | 'à venir';
}

/**
 * Attendu = loyer + charges. Si une échéance a été générée pour le mois (page Transactions),
 * c'est elle qui fait foi ; sinon l'attendu vient du bail et le payé des encaissements du mois.
 * Un paiement rattaché à une échéance n'est compté que là, jamais deux fois.
 */
export async function loyersDuMois(ctx: Contexte, p: ReturnType<typeof periode>): Promise<LoyerBail[]> {
    const [{ locations }, { payments }, echeances] = await Promise.all([
        ctx.api('/locations'),
        ctx.api(`/finances?start_date=${dateIso(p.debut)}&end_date=${dateIso(p.fin)}&statut=valide`),
        ctx.api(`/finances/schedules?month=${p.mois}&year=${p.annee}`),
    ]);
    const parBail = (liste: any[]) => {
        const m = new Map<number, any[]>();
        for (const x of liste) { const l = m.get(x.lease_id); if (l) l.push(x); else m.set(x.lease_id, [x]); }
        return m;
    };
    const ech = parBail(echeances), libres = parBail(payments.filter((x: any) =>
        ['loyer', 'charges'].includes(String(x.type).toLowerCase()) && x.schedule_id == null));
    const aujourdhui = jourLocal(ctx.maintenant);
    const enCours = locations.filter((b: any) => estEnCours(b) && (lireDate(b.date_debut)?.getTime() ?? 0) <= p.fin.getTime());

    // Préfinancement : ce qu'il en reste dépend des loyers reçus depuis l'entrée. On ne lit ces
    // paiements que si un bail préfinancé peut encore être couvert (0 : épuisé même sans rien déduire).
    const rang = (b: any) => { const d = lireDate(b.date_debut); return d ? (p.annee - d.getFullYear()) * 12 + p.mois - 1 - d.getMonth() : -1; };
    const credit = (b: any, dejaPaye: number) => b.type_paiement === 'echelonne' ? 0
        : prefinancementRestant({ loyer: nombre(b.loyer_mensuel), charges: nombre(b.charges_mensuelles), avance: nombre(b.avance) }, rang(b), dejaPaye);
    const prefinances = enCours.filter((b: any) => rang(b) > 0 && credit(b, Infinity) > 0);
    const dejaPaye = new Map<number, number>();
    if (prefinances.length) {
        const debut = new Date(Math.min(...prefinances.map((b: any) => lireDate(b.date_debut)!.getTime())));
        // Un an de marge : un loyer peut être reçu avant l'entrée, la règle SQL le compte aussi.
        const avant = await ctx.api(`/finances?start_date=${dateIso(new Date(debut.getFullYear() - 1, debut.getMonth(), 1))}&end_date=${dateIso(new Date(p.annee, p.mois - 1, 0))}&statut=valide`);
        for (const x of avant.payments) {
            if (['loyer', 'charges'].includes(String(x.type).toLowerCase())) dejaPaye.set(x.lease_id, (dejaPaye.get(x.lease_id) ?? 0) + nombre(x.amount));
        }
    }

    return enCours
        .map((bail: any): LoyerBail => {
            const miennes = ech.get(bail.id) || [];
            const somme = (l: any[], cle: string) => l.reduce((s, x) => s + nombre(x[cle]), 0);
            // Bail échelonné : seules ses échéances comptent, il peut n'y en avoir aucune ce mois-ci.
            const attendu = miennes.length || bail.type_paiement === 'echelonne' ? somme(miennes, 'total_amount')
                : nombre(bail.loyer_mensuel) + nombre(bail.charges_mensuelles);
            // 'paid' fait foi même si amount_paid n'a pas été tenu à jour (anciennes échéances).
            const soldees = miennes.map(e => e.status === 'paid' ? { ...e, amount_paid: Math.max(nombre(e.amount_paid), nombre(e.total_amount)) } : e);
            const paye = somme(soldees, 'amount_paid') + somme(libres.get(bail.id) || [], 'amount');
            const prefinance = Math.min(Math.max(0, attendu - paye), credit(bail, dejaPaye.get(bail.id) ?? 0));
            const reste = Math.max(0, attendu - paye - prefinance);
            const echeance = lireDate(miennes[0]?.due_date)
                || new Date(p.annee, p.mois - 1, Math.min(nombre(bail.jour_echeance) || 5, p.fin.getDate()));
            const etat = reste === 0 ? 'payé' : echeance < aujourdhui ? 'en retard' : paye > 0 ? 'partiel' : 'à venir';
            return { bail, attendu, paye, prefinance, reste, echeance, etat };
        })
        .filter((l: LoyerBail) => l.attendu > 0 || l.paye > 0);
}

const nomLoc = (ctx: Contexte, bail: any) =>
    ctx.annuaire.trouver(`LOC_${bail.tenant_id}`)?.libelle ?? `${bail.locataire_prenoms ?? ''} ${bail.locataire_nom ?? ''}`.trim();
/** À dire au modèle : un loyer « payé » sans encaissement ce mois-ci l'a été d'avance, à l'entrée. */
const avance = (l: LoyerBail) => l.prefinance > 0 ? { regle_par_prefinancement: fcfa(l.prefinance) } : {};
const lotDe = (ctx: Contexte, bail: any) => ctx.annuaire.masquer(String(bail.ref_lot ?? ''));
const total = (l: LoyerBail[], cle: 'attendu' | 'paye' | 'prefinance' | 'reste') => l.reduce((s, x) => s + x[cle], 0);
// Sans cette case, « attendu 85 000, encaissé 0, reste 0 » semblerait faux.
const caseAvance = (l: LoyerBail[]) => total(l, 'prefinance') > 0 ? [{ label: "Payé d'avance", valeur: fcfa(total(l, 'prefinance')) }] : [];

// ── Relances d'impayés ────────────────────────────────────────────────────────

/** Jours écoulés depuis la dernière relance de chaque locataire ; null si l'historique est illisible. */
async function dernieresRelances(ctx: Contexte): Promise<Map<number, Date> | null> {
    const r = await ctx.api('/locataires/relances').catch(() => null);
    return r && new Map(r.relances.map((x: any) => [x.tenant_id, new Date(x.created_at)]));
}
const relanceVue = (ctx: Contexte, relances: Map<number, Date> | null, id: number): string => {
    if (!relances) return 'historique indisponible';
    const d = relances.get(id);
    // Pas « jamais » : un appel ou un message écrit hors de HopeGestion n'est pas connu ici.
    if (!d) return 'aucune relance enregistrée dans HopeGestion';
    const jours = joursEntre(d, ctx.maintenant);
    return `${dateFr(d)} (${jours <= 0 ? "aujourd'hui" : jours === 1 ? 'hier' : `il y a ${jours} jours`})`;
};

// ── Catalogue ─────────────────────────────────────────────────────────────────

const OUTILS: Outil[] = [
    {
        nom: 'loyers_du_mois',
        description: "Loyers d'un mois : attendu, encaissé, reste à payer, et la liste des locataires. À utiliser pour les retards, les impayés, « qui a payé », « qui n'a pas payé ».",
        parametres: schema({
            ...PARAMS_PERIODE,
            filtre: { type: 'string', enum: ['en_retard', 'non_soldes', 'payes', 'tous'], description: "en_retard = échéance dépassée et loyer pas entièrement payé (par défaut) ; non_soldes = tout ce qui reste à payer, échéance à venir comprise." },
            proprietaire: { type: 'string', description: 'Code PROP_… pour se limiter à un propriétaire.' },
        }),
        async executer(ctx, args) {
            const p = periode(ctx, args);
            const prop = args.proprietaire ? trouver(ctx, args.proprietaire, 'PROP') : null;
            const filtre = ['en_retard', 'non_soldes', 'payes', 'tous'].includes(String(args.filtre)) ? String(args.filtre) : 'en_retard';
            const tout = (await loyersDuMois(ctx, p)).filter(l => !prop || l.bail.owner_id === prop.id);
            const liste = tout
                .filter(l => filtre === 'tous' ? true : filtre === 'payes' ? l.reste === 0 : filtre === 'non_soldes' ? l.reste > 0 : l.etat === 'en retard')
                .sort((a, b) => b.reste - a.reste);
            const retard = tout.filter(l => l.etat === 'en retard');
            const titres: Record<string, string> = { en_retard: 'Loyers en retard', non_soldes: 'Loyers non soldés', payes: 'Loyers payés', tous: 'Loyers' };
            return {
                donnees: {
                    periode: p.nom, portee: 'baux en cours uniquement', proprietaire: prop?.code,
                    baux_en_cours: tout.length, total_attendu: fcfa(total(tout, 'attendu')),
                    total_encaisse: fcfa(total(tout, 'paye')), total_regle_par_prefinancement: fcfa(total(tout, 'prefinance')), total_reste: fcfa(total(tout, 'reste')),
                    // Un locataire peut avoir deux logements : loyers et personnes ne se comptent pas pareil.
                    loyers_en_retard: retard.length, locataires_en_retard: new Set(retard.map(l => l.bail.tenant_id)).size, total_en_retard: fcfa(total(retard, 'reste')),
                    liste: titres[filtre], loyers_dans_liste: liste.length, locataires_dans_liste: new Set(liste.map(l => l.bail.tenant_id)).size, total_reste_dans_liste: fcfa(total(liste, 'reste')),
                    locataires: liste.slice(0, MAX_LIGNES).map(l => ({
                        locataire: `LOC_${l.bail.tenant_id}`, lot: lotDe(ctx, l.bail), attendu: fcfa(l.attendu), paye: fcfa(l.paye),
                        reste: fcfa(l.reste), echeance: dateFr(l.echeance), etat: l.etat, ...avance(l),
                        ...(l.etat === 'en retard' ? { jours_de_retard: joursEntre(l.echeance, ctx.maintenant) } : {}),
                    })),
                    non_affiches: Math.max(0, liste.length - MAX_LIGNES),
                },
                carte: {
                    titre: `${titres[filtre]} · ${p.nom}`,
                    resume: [
                        { label: 'Attendu', valeur: fcfa(total(tout, 'attendu')) },
                        { label: 'Encaissé', valeur: fcfa(total(tout, 'paye')) }, ...caseAvance(tout),
                        { label: 'Reste', valeur: fcfa(total(tout, 'reste')) },
                    ],
                    lignes: liste.slice(0, MAX_LIGNES).map(l => ({
                        titre: nomLoc(ctx, l.bail), detail: `${l.bail.ref_lot ?? 'Lot'} · échéance ${dateFr(l.echeance)} · ${l.etat}`,
                        valeur: fcfa(filtre === 'payes' ? l.paye : l.reste),
                        ton: l.etat === 'en retard' ? 'alerte' : l.etat === 'payé' ? 'ok' : 'neutre', lien: lienBail(l.bail.id),
                    })),
                    autres: Math.max(0, liste.length - MAX_LIGNES), lien: '/dashboard/finances',
                },
            };
        },
    },
    {
        nom: 'preparer_relances',
        description: "Prépare des relances de loyer : choisit les locataires et donne un lien vers la page Relances, où ils sont sélectionnés avec leur message. À utiliser dès que l'utilisateur veut relancer, rappeler, prévenir ou écrire à un locataire pour un loyer. Ne rédige pas les messages toi-même. Rien n'est envoyé.",
        parametres: schema({
            type: { type: 'string', enum: ['retard', 'proche'], description: 'retard = loyers dont la date est dépassée (par défaut) ; proche = loyers à payer dans les 7 prochains jours.' },
            locataires: { type: 'array', items: { type: 'string' }, description: 'Codes LOC_… des locataires à relancer. Absent = tous ceux de la liste.' },
            proprietaire: { type: 'string', description: 'Code PROP_… pour se limiter à un propriétaire.' },
            jours_de_retard_min: { type: 'integer', description: 'Retard minimum en jours. « plus de 10 jours » = 11.' },
            mois_en_cours_seulement: { type: 'boolean', description: 'true = ne réclamer que le mois en cours. Absent = les mois précédents impayés sont réclamés aussi.' },
        }),
        async executer(ctx, args) {
            let type = args.type === 'proche' ? 'proche' : 'retard';
            const prop = args.proprietaire ? trouver(ctx, args.proprietaire, 'PROP') : null;
            const demandes = args.locataires == null ? [] : [args.locataires].flat().map(c => trouver(ctx, c, 'LOC'));
            const voulus = new Set(demandes.map(e => e.id));
            const minimum = args.jours_de_retard_min == null ? 0 : Number(args.jours_de_retard_min);
            if (!Number.isInteger(minimum) || minimum < 0) throw new ErreurArgument('jours_de_retard_min doit être un nombre entier positif.');
            const courant = args.mois_en_cours_seulement === true;
            // La page et l'assistant lisent la même route : mêmes locataires, mêmes montants.
            const [{ relances }, dernieres] = await Promise.all([ctx.api(`/relances?precedents=${courant ? 0 : 1}`), dernieresRelances(ctx)]);
            const choisir = (t: string) => relances.filter((r: any) => r.type === t && (!prop || r.owner_id === prop.id)
                && (!voulus.size || voulus.has(r.tenant_id)) && (t === 'proche' || -r.jours >= minimum));
            let choisis = choisir(type);
            // « Relance Koffi » alors qu'il n'est pas en retard mais doit payer bientôt (ou l'inverse) :
            // on prend la liste où il figure, et le modèle doit le dire.
            const autre = type === 'retard' ? 'proche' : 'retard';
            const change = !choisis.length && voulus.size > 0 && !minimum && choisir(autre).length > 0;
            if (change) { type = autre; choisis = choisir(autre); }
            const ids = [...new Set<number>(choisis.map((r: any) => r.tenant_id))];
            const somme = fcfa(choisis.reduce((s: number, r: any) => s + nombre(r.montant), 0));
            const quand = (j: number) => j < 0 ? `${-j} jour${j < -1 ? 's' : ''} de retard` : j === 0 ? "à payer aujourd'hui" : `à payer dans ${j} jour${j > 1 ? 's' : ''}`;
            const liste = type === 'retard' ? 'en retard' : 'échéance proche';
            return {
                donnees: {
                    liste, ...(change ? { attention: `Pas dans la liste demandée, mais dans « ${liste} » : dis-le.` } : {}),
                    locataires_selectionnes: ids.length, total_a_reclamer: somme,
                    mois_reclames: courant ? 'mois en cours seulement' : 'mois en cours et mois précédents impayés',
                    sans_numero_valide: choisis.filter((r: any) => !r.telephone).length,
                    a_dire: ids.length
                        ? "La sélection est prête : le bouton sous ta réponse ouvre la page Relances, où l'utilisateur relit puis envoie lui-même. Rien n'est envoyé. Un locataire à vérifier ou relancé depuis moins de 3 jours n'y est pas coché d'avance : signale-le."
                        : 'Aucun loyer à réclamer pour cette demande, donc aucune sélection.',
                    locataires: choisis.slice(0, MAX_LIGNES).map((r: any) => ({
                        locataire: `LOC_${r.tenant_id}`, reste: fcfa(nombre(r.montant)), mois: r.periode, situation: quand(r.jours),
                        numero: r.telephone ? 'valide' : 'absent ou invalide', derniere_relance: relanceVue(ctx, dernieres, r.tenant_id),
                        ...(r.a_verifier ? { a_verifier: r.a_verifier } : {}),
                    })),
                    // Demandé mais rien à réclamer : dire pourquoi, plutôt que l'oublier en silence.
                    ...(voulus.size ? { rien_a_reclamer: demandes.filter(e => !ids.includes(e.id)).map(e => e.code) } : {}),
                    non_affiches: Math.max(0, choisis.length - MAX_LIGNES),
                },
                ...(ids.length ? {
                    carte: {
                        // Deux cartes de même titre sont fusionnées : le nom ou le propriétaire les distingue.
                        titre: `Relances · ${ids.length === 1 ? choisis[0].nom : `${ids.length} locataires, ${liste}`}${prop ? ` · ${prop.libelle}` : ''}`,
                        resume: [{ label: 'Total à réclamer', valeur: somme }],
                        lignes: choisis.slice(0, MAX_LIGNES).map((r: any): LigneCarte => ({
                            titre: r.nom, detail: `${r.periode} · ${quand(r.jours)}`, valeur: fcfa(nombre(r.montant)), ton: type === 'retard' ? 'alerte' : 'neutre',
                        })),
                        autres: Math.max(0, choisis.length - MAX_LIGNES),
                        // Des numéros, pas des montants : la page recalcule tout, un lien d'hier reste juste.
                        lien: `/dashboard/relances?type=${type}&pour=${ids.join(',')}${courant ? '&mois=courant' : ''}`,
                        action: 'Relire et envoyer',
                    },
                } : {}),
            };
        },
    },
    {
        nom: 'bilan_financier',
        description: "Argent d'un mois : total encaissé (loyers et autres paiements), dépenses (remboursements de prêts compris), solde. Ne donne pas la liste des locataires.",
        parametres: schema(PARAMS_PERIODE),
        async executer(ctx, args) {
            const p = periode(ctx, args);
            const s = await ctx.api(`/finances/stats?month=${p.mois}&year=${p.annee}`);
            const [encaisse, depenses, solde] = [s.encashed_month, s.expenses_month, s.net_balance].map(nombre) as [number, number, number];
            return {
                donnees: { periode: p.nom, total_encaisse: fcfa(encaisse), depenses: fcfa(depenses), solde: fcfa(solde) },
                carte: {
                    titre: `Bilan · ${p.nom}`, lignes: [], lien: '/dashboard/finances',
                    resume: [{ label: 'Encaissé', valeur: fcfa(encaisse) }, { label: 'Dépenses', valeur: fcfa(depenses) }, { label: 'Solde', valeur: fcfa(solde) }],
                },
            };
        },
    },
    {
        nom: 'baux_a_echeance',
        description: 'Baux en cours dont la date de fin approche, et baux dont la date de fin est déjà passée.',
        parametres: schema({ jours: { type: 'integer', description: 'Horizon en jours, de 1 à 730. Absent = 60.' } }),
        async executer(ctx, args) {
            const jours = args.jours == null ? 60 : Number(args.jours);
            if (!Number.isInteger(jours) || jours < 1 || jours > 730) throw new ErreurArgument('jours doit être entre 1 et 730.');
            const { locations } = await ctx.api('/locations');
            const avecFin = locations.filter(estEnCours)
                .map((bail: any) => ({ bail, fin: lireDate(bail.date_fin) })).filter((x: any) => x.fin)
                .map((x: any) => ({ ...x, reste: joursEntre(ctx.maintenant, x.fin) }))
                .sort((a: any, b: any) => a.reste - b.reste);
            const proches = avecFin.filter((x: any) => x.reste >= 0 && x.reste <= jours);
            const depasses = avecFin.filter((x: any) => x.reste < 0);
            const ligne = (x: any) => ({ locataire: `LOC_${x.bail.tenant_id}`, lot: lotDe(ctx, x.bail), date_fin: dateFr(x.fin) });
            return {
                donnees: {
                    horizon_jours: jours, nombre_a_echeance: proches.length,
                    a_echeance: proches.slice(0, MAX_LIGNES).map((x: any) => ({ ...ligne(x), jours_restants: x.reste })),
                    nombre_date_depassee: depasses.length,
                    date_depassee: depasses.slice(0, MAX_LIGNES).map((x: any) => ({ ...ligne(x), depuis_jours: -x.reste })),
                },
                carte: {
                    titre: `Fins de bail · ${jours} jours`, lien: '/dashboard/locations',
                    lignes: [...depasses, ...proches].slice(0, MAX_LIGNES).map((x: any) => ({
                        titre: nomLoc(ctx, x.bail), detail: `${x.bail.ref_lot ?? 'Lot'} · fin le ${dateFr(x.fin)}`,
                        valeur: x.reste < 0 ? 'Date dépassée' : x.reste === 0 ? "Aujourd'hui" : `${x.reste} j`,
                        ton: x.reste < 30 ? 'alerte' : 'neutre', lien: lienBail(x.bail.id),
                    })),
                    autres: Math.max(0, depasses.length + proches.length - MAX_LIGNES),
                },
            };
        },
    },
    {
        nom: 'fiche_locataire',
        description: "Un locataire précis : ses baux, ce qu'il doit ce mois-ci, ses derniers paiements et la date de sa dernière relance.",
        parametres: schema({ locataire: { type: 'string', description: 'Code LOC_… du locataire.' } }, ['locataire']),
        async executer(ctx, args) {
            const loc = trouver(ctx, args.locataire, 'LOC');
            const { locations } = await ctx.api('/locations');
            const baux = locations.filter((b: any) => b.tenant_id === loc.id);
            const [paiements, situation, relances] = await Promise.all([
                Promise.all(baux.map((b: any) => ctx.api(`/finances?lease_id=${b.id}&page=1&limit=6`))),
                loyersDuMois(ctx, periode(ctx, {})),
                dernieresRelances(ctx),
            ]);
            const derniers = paiements.flatMap((r: any) => r.payments)
                .sort((a: any, b: any) => +new Date(b.payment_date) - +new Date(a.payment_date)).slice(0, 6);
            const mois = situation.filter(l => l.bail.tenant_id === loc.id);
            const jour = (v: unknown) => { const d = lireDate(v); return d ? dateFr(d) : 'non renseignée'; };
            return {
                donnees: {
                    locataire: loc.code, nombre_de_baux: baux.length, derniere_relance_impaye: relanceVue(ctx, relances, loc.id),
                    baux: baux.map((b: any) => ({
                        lot: lotDe(ctx, b), statut: b.statut, debut: jour(b.date_debut), fin: jour(b.date_fin),
                        loyer: fcfa(nombre(b.loyer_mensuel)), charges: fcfa(nombre(b.charges_mensuelles)),
                    })),
                    mois_en_cours: mois.map(l => ({
                        periode: periode(ctx, {}).nom, lot: lotDe(ctx, l.bail), attendu: fcfa(l.attendu), paye: fcfa(l.paye),
                        reste: fcfa(l.reste), echeance: dateFr(l.echeance), etat: l.etat, ...avance(l),
                    })),
                    derniers_paiements: derniers.map((x: any) => ({ date: jour(x.payment_date), montant: fcfa(nombre(x.amount)), type: x.type, statut: x.statut })),
                },
                carte: {
                    titre: loc.libelle, lien: `/dashboard/locataires/${loc.id}`,
                    resume: mois.length ? [
                        { label: 'Attendu ce mois', valeur: fcfa(total(mois, 'attendu')) },
                        { label: 'Payé', valeur: fcfa(total(mois, 'paye')) }, ...caseAvance(mois),
                        { label: 'Reste', valeur: fcfa(total(mois, 'reste')) },
                    ] : [],
                    lignes: [
                        ...baux.map((b: any): LigneCarte => ({ titre: `Bail ${b.ref_lot ?? ''}`.trim(), detail: `${b.statut} · fin : ${jour(b.date_fin)}`, valeur: fcfa(nombre(b.loyer_mensuel)), lien: lienBail(b.id) })),
                        ...derniers.map((x: any): LigneCarte => ({ titre: `Paiement du ${jour(x.payment_date)}`, detail: x.type, valeur: fcfa(nombre(x.amount)), ton: x.statut === 'valide' ? 'ok' : 'neutre' })),
                    ],
                },
            };
        },
    },
    {
        nom: 'lots_vacants',
        description: 'Lots libres, avec leur loyer.',
        parametres: schema(),
        async executer(ctx) {
            const { lots } = await ctx.api('/biens/lots');
            const libres = lots.filter((l: any) => ['libre', 'disponible', 'vacant'].includes(String(l.statut).toLowerCase()))
                .sort((a: any, b: any) => b.loyer - a.loyer);
            const manque = libres.reduce((s: number, l: any) => s + nombre(l.loyer), 0);
            return {
                donnees: {
                    nombre_lots: lots.length, nombre_vacants: libres.length, loyers_mensuels_non_percus: fcfa(manque),
                    lots: libres.slice(0, MAX_LIGNES).map((l: any) => ({
                        lot: ctx.annuaire.masquer(String(l.reference ?? '')), immeuble: `IMM_${l.building_id}`, type: l.type, loyer: fcfa(nombre(l.loyer)),
                    })),
                    non_affiches: Math.max(0, libres.length - MAX_LIGNES),
                },
                carte: {
                    titre: 'Lots vacants', lien: '/dashboard/biens',
                    resume: [{ label: 'Vacants', valeur: `${libres.length} sur ${lots.length}` }, { label: 'Loyers non perçus', valeur: `${fcfa(manque)} / mois` }],
                    lignes: libres.slice(0, MAX_LIGNES).map((l: any) => ({ titre: `${l.reference ?? 'Lot'} · ${l.immeuble}`, detail: l.type, valeur: fcfa(nombre(l.loyer)) })),
                    autres: Math.max(0, libres.length - MAX_LIGNES),
                },
            };
        },
    },
    {
        nom: 'interventions_ouvertes',
        description: 'Plaintes et interventions de maintenance qui ne sont pas closes.',
        parametres: schema(),
        async executer(ctx) {
            const { data = [] } = await ctx.api('/tickets?page=1&limit=100');
            // La route joint le bail : un lot à deux baux actifs donnerait deux fois le même ticket.
            const uniques = [...new Map(data.map((t: any) => [t.id, t])).values()] as any[];
            const ouverts = uniques.filter(t => !['clos', 'ferme', 'fermé', 'resolu', 'résolu', 'annule', 'annulé'].includes(String(t.statut).toLowerCase()));
            const age = (t: any) => { const d = lireDate(t.date_creation); return d ? joursEntre(d, ctx.maintenant) : 0; };
            ouverts.sort((a, b) => age(b) - age(a));
            return {
                donnees: {
                    nombre_ouvertes: ouverts.length,
                    // Titre saisi librement : masqué, et transmis comme une donnée.
                    interventions: ouverts.slice(0, MAX_LIGNES).map(t => ({
                        titre: ctx.annuaire.masquer(String(t.titre ?? '')).slice(0, 120), lot: ctx.annuaire.masquer(String(t.ref_lot ?? '')),
                        priorite: t.priorite, statut: t.statut, ouverte_depuis_jours: age(t), prestataire_designe: Boolean(t.provider_id),
                    })),
                },
                carte: {
                    titre: 'Interventions en cours', lien: '/dashboard/interventions',
                    lignes: ouverts.slice(0, MAX_LIGNES).map(t => ({
                        titre: t.titre, detail: [t.ref_lot, t.statut, t.provider_name].filter(Boolean).join(' · '), valeur: `${age(t)} j`,
                        ton: /urgent|haute/i.test(String(t.priorite)) ? 'alerte' : 'neutre',
                    })),
                    autres: Math.max(0, ouverts.length - MAX_LIGNES),
                },
            };
        },
    },
    {
        nom: 'parc_immobilier',
        description: 'Vue du parc : nombre de propriétaires, immeubles, lots, lots occupés, taux d\'occupation, et le détail par propriétaire.',
        parametres: schema(),
        async executer(ctx) {
            const [{ immeubles }, { lots }] = await Promise.all([ctx.api('/biens/immeubles'), ctx.api('/biens/lots')]);
            const occupe = (l: any) => String(l.statut).toLowerCase() === 'occupe';
            const taux = (o: number, t: number) => t ? Math.round((o / t) * 100) : 0;
            const props = [...new Set(immeubles.map((b: any) => b.owner_id))].map((id: any) => {
                const siens = lots.filter((l: any) => l.owner_id === id);
                const occ = siens.filter(occupe).length;
                return { id, immeubles: immeubles.filter((b: any) => b.owner_id === id).length, lots: siens.length, occupes: occ, taux: taux(occ, siens.length) };
            }).sort((a, b) => b.lots - a.lots);
            const occupes = lots.filter(occupe).length;
            return {
                donnees: {
                    nombre_proprietaires_avec_immeuble: props.length, nombre_immeubles: immeubles.length, nombre_lots: lots.length,
                    lots_occupes: occupes, taux_occupation: `${taux(occupes, lots.length)} %`,
                    par_proprietaire: props.slice(0, MAX_LIGNES).map(x => ({ proprietaire: `PROP_${x.id}`, immeubles: x.immeubles, lots: x.lots, lots_occupes: x.occupes, taux_occupation: `${x.taux} %` })),
                    non_affiches: Math.max(0, props.length - MAX_LIGNES),
                },
                carte: {
                    titre: 'Parc immobilier', lien: '/dashboard/biens',
                    resume: [{ label: 'Immeubles', valeur: String(immeubles.length) }, { label: 'Lots occupés', valeur: `${occupes} sur ${lots.length}` }, { label: 'Occupation', valeur: `${taux(occupes, lots.length)} %` }],
                    lignes: props.slice(0, MAX_LIGNES).map(x => ({
                        titre: ctx.annuaire.trouver(`PROP_${x.id}`)?.libelle ?? 'Propriétaire', detail: `${x.immeubles} immeuble${x.immeubles > 1 ? 's' : ''} · ${x.occupes} lot${x.occupes > 1 ? 's' : ''} occupé${x.occupes > 1 ? 's' : ''} sur ${x.lots}`, valeur: `${x.taux} %`,
                    })),
                    autres: Math.max(0, props.length - MAX_LIGNES),
                },
            };
        },
    },
    {
        nom: 'paiements_recents',
        description: "Paiements reçus sur une période de quelques jours. À utiliser pour « qui a payé cette semaine », « les derniers paiements ».",
        parametres: schema({ jours: { type: 'integer', description: 'Nombre de jours en arrière, de 1 à 365. Absent = 7.' } }),
        async executer(ctx, args) {
            const jours = args.jours == null ? 7 : Number(args.jours);
            if (!Number.isInteger(jours) || jours < 1 || jours > 365) throw new ErreurArgument('jours doit être entre 1 et 365.');
            const depuis = new Date(ctx.maintenant.getFullYear(), ctx.maintenant.getMonth(), ctx.maintenant.getDate() - jours);
            const { payments } = await ctx.api(`/finances?start_date=${dateIso(depuis)}&end_date=${dateIso(ctx.maintenant)}&statut=valide`);
            const { locations } = await ctx.api('/locations');
            const bail = new Map<number, any>(locations.map((b: any) => [b.id, b]));
            const somme = payments.reduce((s: number, x: any) => s + nombre(x.amount), 0);
            const vus = payments.slice(0, MAX_LIGNES);
            const jour = (x: any) => dateFr(lireDate(x.payment_date)!);
            return {
                donnees: {
                    depuis: dateFr(depuis), nombre_jours: jours, nombre_paiements: payments.length, total: fcfa(somme),
                    paiements: vus.map((x: any) => ({ date: jour(x), locataire: bail.has(x.lease_id) ? `LOC_${bail.get(x.lease_id).tenant_id}` : 'inconnu', montant: fcfa(nombre(x.amount)), type: x.type })),
                    non_affiches: Math.max(0, payments.length - MAX_LIGNES),
                },
                carte: {
                    titre: `Paiements reçus · ${jours} jours`, lien: '/dashboard/finances',
                    resume: [{ label: 'Paiements', valeur: String(payments.length) }, { label: 'Total', valeur: fcfa(somme) }],
                    lignes: vus.map((x: any) => ({ titre: `${x.locataire_prenoms ?? ''} ${x.locataire_nom ?? ''}`.trim(), detail: `${jour(x)} · ${x.type}`, valeur: fcfa(nombre(x.amount)), ton: 'ok' as const })),
                    autres: Math.max(0, payments.length - MAX_LIGNES),
                },
            };
        },
    },
];

const parNom = new Map(OUTILS.map(o => [o.nom, o]));
export const definitions: DefinitionOutil[] = OUTILS.map(({ nom, description, parametres }) => ({ nom, description, parametres }));

/** Exécute un outil. Toute erreur devient une explication pour le modèle, jamais un chiffre à 0. */
export async function executerOutil(ctx: Contexte, nom: string, argumentsJson: string): Promise<ResultatOutil> {
    const outil = parNom.get(nom);
    if (!outil) return { donnees: { erreur: "Cet outil n'existe pas." } };
    try {
        const args = JSON.parse(argumentsJson || '{}');
        if (typeof args !== 'object' || args === null || Array.isArray(args)) throw new ErreurArgument('Paramètres invalides.');
        // null = paramètre absent (voir `schema`) : retiré ici, pour qu'aucun outil n'ait à y penser.
        return await outil.executer(ctx, Object.fromEntries(Object.entries(args).filter(([, v]) => v !== null)));
    } catch (e) {
        if (e instanceof ErreurArgument) return { donnees: { erreur: e.message } };
        if (e instanceof SyntaxError) return { donnees: { erreur: 'Paramètres illisibles : envoie un objet JSON.' } };
        if (e instanceof ErreurApi && e.statut === 403) return { donnees: { erreur: "L'utilisateur n'a pas le droit de consulter ces données. Dis-le lui." } };
        console.error(`[AGENT] Outil ${nom} en échec:`, (e as Error).message);
        return { donnees: { erreur: 'Données momentanément indisponibles. Dis-le, sans rien supposer.' } };
    }
}
