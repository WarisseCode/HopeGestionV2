// Outils de l'agent : lecture seule (une relance est un texte affiché, jamais envoyé). Le modèle choisit l'outil, le code fait le travail.
//
// Chaque outil appelle les routes existantes de l'API AVEC LE JETON DE L'UTILISATEUR : droits
// (permission_matrix) et cloisonnement par propriétaire (tenantGuard) sont donc ceux des écrans.
// Il renvoie deux choses :
//  - `donnees` : ce que voit le modèle (codes LOC_12 à la place des noms, totaux déjà calculés) ;
//  - `carte`   : ce que voit l'utilisateur, avec les vrais noms, sans passer par le modèle.
import { Annuaire, Entree } from './masquage';
import type { DefinitionOutil } from './gateway';
import { deMois, prefinancementRestant } from '../../utils/loyersDuMois';
import { normaliserTelephone } from '../../utils/reservationPublique';

export interface LigneCarte { titre: string; detail?: string; valeur?: string; ton?: 'alerte' | 'ok' | 'neutre'; lien?: string }
/** Relance prête à relire. `telephone` au format international, null s'il est absent ou inutilisable. */
export interface MessageRelance { locataire_id: number; nom: string; detail: string; montant: string; telephone: string | null; texte: string; periode?: string }
export interface Carte {
    titre: string; resume?: { label: string; valeur: string }[]; lignes: LigneCarte[]; autres?: number; lien?: string;
    messages?: MessageRelance[];
    /** Les cartes restent dans l'historique : l'écran bloque l'envoi d'une relance d'un autre jour. */
    prepare_le?: string;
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

const MAX_RELANCES = 50;

/**
 * Texte d'une relance, écrit par le code et non par le modèle : le nom, le numéro et le montant
 * ne sortent donc pas de HopeGestion, et le montant est celui des écrans.
 */
export function texteRelance(nom: string, mois: string, loyers: LoyerBail[], signature: string): string {
    const logement = (b: any) => [b.ref_lot, b.immeuble_nom].filter(Boolean).join(', ');
    const lignes = loyers.map(l => {
        const lieu = logement(l.bail);
        return `- ${lieu ? `${lieu} : ` : ''}${fcfa(l.reste)}, échéance du ${dateFr(l.echeance)}${l.reste < l.attendu ? ` (${fcfa(l.attendu - l.reste)} déjà reçus sur ${fcfa(l.attendu)})` : ''}`;
    });
    // Le montant réclamé comprend les charges : le dire évite « mon loyer n'est pas de ce montant ».
    const charges = loyers.some(l => nombre(l.bail.charges_mensuelles) > 0) ? ', charges comprises,' : '';
    return [
        `Bonjour ${nom},`, '',
        `Sauf erreur de notre part, votre loyer ${deMois(mois)}${charges} n'est pas entièrement réglé. Il reste à payer :`,
        ...lignes,
        ...(loyers.length > 1 ? [`Total : ${fcfa(total(loyers, 'reste'))}`] : []), '',
        'Merci de régler ce montant dès que possible. Si vous avez déjà payé, envoyez-nous la preuve de paiement.', '',
        'Cordialement,', ...(signature ? [signature] : []),
    ].join('\n');
}

/** Jours écoulés depuis la dernière relance de chaque locataire ; null si l'historique est illisible. */
async function dernieresRelances(ctx: Contexte): Promise<Map<number, Date> | null> {
    const r = await ctx.api('/locataires/relances').catch(() => null);
    return r && new Map(r.relances.map((x: any) => [x.tenant_id, new Date(x.created_at)]));
}
const relanceVue = (ctx: Contexte, relances: Map<number, Date> | null, id: number): string => {
    if (!relances) return 'historique indisponible';
    const d = relances.get(id);
    // Pas « jamais » : un appel ou un message écrit hors de l'assistant n'est pas connu ici.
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
        description: "Prépare les messages de relance (rappel de loyer impayé) des locataires en retard. À utiliser dès que l'utilisateur veut relancer, rappeler ou écrire à un locataire pour un impayé. Les messages s'affichent à l'écran, prêts à relire : ne les rédige pas toi-même. Rien n'est envoyé.",
        parametres: schema({
            ...PARAMS_PERIODE,
            locataires: { type: 'array', items: { type: 'string' }, description: 'Codes LOC_… des locataires à relancer. Absent = tous ceux qui sont en retard.' },
            proprietaire: { type: 'string', description: 'Code PROP_… pour se limiter à un propriétaire.' },
        }),
        async executer(ctx, args) {
            const p = periode(ctx, args);
            const prop = args.proprietaire ? trouver(ctx, args.proprietaire, 'PROP') : null;
            const demandes = args.locataires == null ? [] : [args.locataires].flat().map(c => trouver(ctx, c, 'LOC'));
            const voulus = new Set(demandes.map(e => e.id));
            const [tout, { locataires }, relances, profil] = await Promise.all([
                loyersDuMois(ctx, p), ctx.api('/locataires'), dernieresRelances(ctx),
                // Le nom ne sert qu'à signer : sans lui, le gestionnaire complète le message.
                ctx.api('/auth/profile').catch(() => null),
            ]);
            // L'API coupe le nom du compte au premier espace : on le recolle (« Agence » + « du Lac »).
            const signature = [profil?.user?.nom, profil?.user?.prenom].filter(Boolean).join(' ');
            const telephones = new Map<number, unknown>(locataires.map((t: any) => [t.id, t.telephone_principal]));

            // Un message par locataire, même s'il a plusieurs logements en retard.
            const parLocataire = new Map<number, LoyerBail[]>();
            for (const l of tout) {
                if (l.etat !== 'en retard' || (prop && l.bail.owner_id !== prop.id) || (voulus.size && !voulus.has(l.bail.tenant_id))) continue;
                parLocataire.set(l.bail.tenant_id, [...(parLocataire.get(l.bail.tenant_id) ?? []), l]);
            }
            const groupes = [...parLocataire].map(([id, loyers]) => ({ id, loyers, reste: total(loyers, 'reste'), telephone: normaliserTelephone(telephones.get(id)) }))
                .sort((a, b) => b.reste - a.reste);
            const vus = groupes.slice(0, MAX_RELANCES);
            const somme = fcfa(groupes.reduce((s, g) => s + g.reste, 0));
            const retard = (loyers: LoyerBail[]) => Math.max(...loyers.map(l => joursEntre(l.echeance, ctx.maintenant)));
            return {
                donnees: {
                    periode: p.nom, messages_prepares: vus.length, total_a_reclamer: somme,
                    sans_numero_valide: vus.filter(g => !g.telephone).length,
                    a_dire: vus.length
                        ? `Les messages sont affichés juste en dessous, à relire. Rien n'est envoyé.${vus.some(g => g.telephone) ? " L'utilisateur ouvre lui-même chaque message dans WhatsApp." : ''}${vus.some(g => !g.telephone) ? " Sans numéro valide, WhatsApp est impossible : il faut corriger la fiche du locataire ou copier le message." : ''}${relances?.size ? " Si derniere_relance date de moins de 7 jours, signale-le." : ''}`
                        : "Aucun message : pas de loyer en retard pour cette demande sur cette période.",
                    locataires: vus.slice(0, MAX_LIGNES).map(g => ({
                        locataire: `LOC_${g.id}`, reste: fcfa(g.reste), jours_de_retard: retard(g.loyers), numero: g.telephone ? 'valide' : 'absent ou invalide',
                        derniere_relance: relanceVue(ctx, relances, g.id),
                    })),
                    // Demandé mais pas en retard : dire pourquoi, plutôt que l'oublier en silence.
                    ...(voulus.size ? { sans_retard: demandes.filter(e => !parLocataire.has(e.id)).map(e => e.code) } : {}),
                    non_affiches: groupes.length - vus.length,
                },
                ...(vus.length ? {
                    carte: {
                        // Le nom distingue deux relances demandées à la suite (les cartes de même titre sont fusionnées).
                        titre: vus.length === 1 ? `Relance · ${nomLoc(ctx, vus[0]!.loyers[0]!.bail)} · ${p.nom}` : `Relances à envoyer · ${p.nom}`,
                        resume: [{ label: 'Messages', valeur: String(vus.length) }, { label: 'Total à réclamer', valeur: somme }],
                        lignes: [], autres: groupes.length - vus.length, prepare_le: ctx.maintenant.toISOString(),
                        messages: vus.map(g => {
                            const nom = nomLoc(ctx, g.loyers[0]!.bail);
                            const jours = retard(g.loyers);
                            return {
                                locataire_id: g.id, nom, montant: fcfa(g.reste), telephone: g.telephone, periode: p.nom,
                                detail: `${g.loyers.map(l => l.bail.ref_lot ?? 'Lot').join(', ')} · ${jours} jour${jours > 1 ? 's' : ''} de retard`,
                                texte: texteRelance(nom, p.nom, g.loyers, signature),
                            };
                        }),
                    },
                } : {}),
            };
        },
    },
    {
        nom: 'bilan_financier',
        description: "Argent d'un mois : total encaissé (loyers et autres paiements), dépenses, solde. Ne donne pas la liste des locataires.",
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
