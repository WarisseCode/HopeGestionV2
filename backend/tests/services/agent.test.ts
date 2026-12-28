/**
 * Assistant IA : ce qui ne doit jamais arriver, quel que soit le modèle branché.
 *  - un nom, un téléphone ou un email envoyé au fournisseur ;
 *  - un chiffre inventé affiché au gestionnaire ;
 *  - une donnée indisponible présentée comme « 0 » ou « aucun ».
 */
import { Annuaire } from '../../services/agent/masquage';
import { Preuves } from '../../services/agent/verificateur';
import { definitions, ErreurApi, loyersDuMois } from '../../services/agent/outils';
import { AppelModele, ErreurModele, MessageModele } from '../../services/agent/gateway';
import { repondre, sansMotCode } from '../../services/agent/agent';

const MAINTENANT = new Date(2026, 11, 23, 10);
const jour = (a: number, m: number, j: number) => new Date(a, m - 1, j).toISOString(); // comme pg → JSON

const bail = (id: number, tenant: number, nom: string, prenoms: string, o: Record<string, unknown> = {}) => ({
    id, tenant_id: tenant, locataire_nom: nom, locataire_prenoms: prenoms, owner_id: 3, proprietaire_nom: 'GEDE', ref_lot: `A${id}`,
    loyer_mensuel: '80000.00', charges_mensuelles: '5000.00', jour_echeance: 5, statut: 'actif', type_contrat: 'location',
    date_debut: jour(2026, 1, 1), date_fin: jour(2027, 1, 1), ...o,
});
const donnees = (o: Record<string, any> = {}) => ({
    '/locataires': { locataires: [{ id: 12, nom: 'AGBODJAN', prenoms: 'Koffi' }, { id: 15, nom: 'DOSSOU', prenoms: 'Koffi' }, { id: 18, nom: 'TCHANÉ', prenoms: 'Aïcha' }] },
    '/owners': { owners: [{ id: 3, name: 'GEDE', first_name: 'Paul', type: 'individual' }, { id: 14, name: 'NOUVEAU', type: 'individual' }] },
    '/biens/immeubles': { immeubles: [{ id: 4, nom: 'Résidence Gede', owner_id: 3 }] },
    '/locations': { locations: [bail(1, 12, 'AGBODJAN', 'Koffi'), bail(2, 15, 'DOSSOU', 'Koffi'), bail(3, 18, 'TCHANÉ', 'Aïcha', { jour_echeance: 28 })] },
    '/finances?start_date=2026-12-01&end_date=2026-12-31&statut=valide': { payments: [{ lease_id: 1, amount: '85000.00', type: 'loyer', schedule_id: null }] },
    '/finances/schedules?month=12&year=2026': [],
    ...o,
}) as Record<string, any>;
const apiDe = (d: Record<string, any>) => jest.fn(async (c: string) => {
    if (!(c in d)) throw new ErreurApi(404);
    if (d[c] instanceof Error) throw d[c];
    return d[c];
});
const annuaire = () => { const d = donnees(); return new Annuaire({ locataires: d['/locataires'].locataires, proprietaires: d['/owners'].owners, immeubles: d['/biens/immeubles'].immeubles }); };

/** Modèle scénarisé : rend les réponses dans l'ordre et garde tout ce qu'il a reçu. */
const modele = (...etapes: (string | [string, object])[]) => {
    const recus: MessageModele[][] = [];
    const appeler: AppelModele = async messages => {
        recus.push(structuredClone(messages));
        const e = etapes.shift() ?? '';
        return typeof e === 'string' ? { texte: e, appels: [], jetonsEntree: 100, jetonsSortie: 10 }
            : { texte: '', appels: [{ id: 'abc123def', nom: e[0], arguments: JSON.stringify(e[1]) }], jetonsEntree: 100, jetonsSortie: 10 };
    };
    return { appeler, recus };
};
const poser = (question: string, m: ReturnType<typeof modele>, d = donnees()) =>
    repondre({ question, historique: [], appeler: m.appeler, api: apiDe(d), maintenant: MAINTENANT });

beforeEach(() => { jest.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { jest.restoreAllMocks(); });

describe('Masquage', () => {
    it.each([
        ['Où en est Koffi AGBODJAN ?', 'Où en est LOC_12 ?'],
        ['AGBODJAN Koffi a payé', 'LOC_12 a payé'],
        ['et aicha tchane ?', 'et LOC_18 ?'],
        ['Koffi a payé ?', '(LOC_12 ou LOC_15) a payé ?'],
        ['un nouveau bail pour Dossou', 'un nouveau bail pour LOC_15'],
        ['Résidence Gede', 'IMM_4'],
        ['appelle le +229 97 12 34 56 ou a.b@exemple.com', 'appelle le [téléphone] ou [email]'],
        ['loyer de 15 000 000 FCFA le 2026-12-05', 'loyer de 15 000 000 FCFA le 2026-12-05'],
    ])('« %s » → « %s »', (avant, apres) => { expect(annuaire().masquer(avant)).toBe(apres); });

    it('rend les vrais noms et repère un code inventé', () => {
        expect(annuaire().demasquer('LOC_12 et PROP_3')).toBe('Koffi AGBODJAN et Paul GEDE');
        expect(annuaire().codesInconnus('LOC_12, LOC_99')).toEqual(['LOC_99']);
    });
});

describe('Vérificateur', () => {
    const preuves = () => { const p = new Preuves(); p.ajouterAujourdhui(MAINTENANT); p.ajouter('{"reste":"85 000 FCFA","n":3,"echeance":"05/12/2026"}'); return p; };
    it.each(['Il reste 85 000 FCFA.', 'Il reste 85000 F pour trois locataires, échéance le 5 décembre 2026.', 'Situation de décembre 2026 : 85.000 FCFA', '1. LOC_12\n2. LOC_15', 'le lot A12 est libre'])(
        'accepte « %s »', t => { expect(preuves().injustifies(t)).toEqual([]); });
    it.each([['Il reste 86 000 FCFA.', '86000'], ['Il y a 12 locataires.', '12'], ['quatre retards', '4'], ['échéance le 06/12/2026', '6/12'], ['en mars 2026', '3/2026'], ['environ 85,5', '85.5']])(
        'refuse « %s »', (t, faux) => { expect(preuves().injustifies(t)).toContain(faux); });
    it("un montant affirmé par l'utilisateur ne devient pas une preuve", () => {
        const p = preuves(); p.ajouterQuestion('il doit 900 000 depuis 60 jours');
        expect(p.injustifies('Oui, 900 000 FCFA depuis 60 jours')).toEqual(['900000']);
    });
});

describe('Loyers du mois', () => {
    const calculer = async (d: Record<string, any>) => {
        const p = { mois: 12, annee: 2026, debut: new Date(2026, 11, 1), fin: new Date(2026, 11, 31), nom: 'décembre 2026' };
        return (await loyersDuMois({ api: apiDe(d), annuaire: annuaire(), maintenant: MAINTENANT }, p)).map(l => [l.bail.id, l.attendu, l.paye, l.reste, l.etat]);
    };
    it('payé, en retard, et échéance pas encore passée', async () => {
        expect(await calculer(donnees())).toEqual([[1, 85000, 85000, 0, 'payé'], [2, 85000, 0, 85000, 'en retard'], [3, 85000, 0, 85000, 'à venir']]);
    });
    it("l'échéance générée fait foi et son paiement n'est compté qu'une fois", async () => {
        const d = donnees({
            '/finances/schedules?month=12&year=2026': [{ lease_id: 2, total_amount: '90000', amount_paid: '40000', due_date: jour(2026, 12, 10), status: 'partial' }],
            '/finances?start_date=2026-12-01&end_date=2026-12-31&statut=valide': { payments: [{ lease_id: 2, amount: '40000', type: 'loyer', schedule_id: 7 }, { lease_id: 2, amount: '100000', type: 'caution', schedule_id: null }] },
        });
        expect((await calculer(d))[1]).toEqual([2, 90000, 40000, 50000, 'en retard']);
    });
    it('bail signé en ligne compté, et charges encaissées à part comptées comme payées', async () => {
        const d = donnees({
            '/locations': { locations: [bail(1, 12, 'A', 'B', { statut: 'signe' })] },
            '/finances?start_date=2026-12-01&end_date=2026-12-31&statut=valide': { payments: [
                { lease_id: 1, amount: '80000', type: 'loyer', schedule_id: null }, { lease_id: 1, amount: '5000', type: 'charges', schedule_id: null }] },
        });
        expect(await calculer(d)).toEqual([[1, 85000, 85000, 0, 'payé']]);
    });
    it("mois payés d'avance à l'entrée : couverts, puis dus une fois l'avance épuisée", async () => {
        const b = (id: number, avance: string, mois: number) => bail(id, 12, 'A', 'B', { avance, date_debut: jour(2026, mois, 1), charges_mensuelles: '5000' });
        const avant = '/finances?start_date=2025-10-01&end_date=2026-11-30&statut=valide';
        const d = donnees({ '/locations': { locations: [b(1, '3', 10), b(2, '2', 10), b(3, '160000', 11)] }, [avant]: { payments: [] } });
        expect((await calculer(d)).map(l => l[3])).toEqual([0, 85000, 0]);
        // Le bail 2 a payé octobre à part : son avance couvre novembre et décembre.
        d[avant] = { payments: [{ lease_id: 2, amount: '85000', type: 'loyer', schedule_id: 4 }, { lease_id: 2, amount: '900000', type: 'caution', schedule_id: null }] };
        expect((await calculer(d)).map(l => l[3])).toEqual([0, 0, 0]);
    });
    it('ignore les baux terminés, les ventes, et les baux échelonnés sans échéance ce mois-ci', async () => {
        const d = donnees({ '/locations': { locations: [bail(1, 12, 'A', 'B', { statut: 'resilie' }), bail(2, 15, 'A', 'B', { type_contrat: 'vente' }), bail(3, 18, 'A', 'B', { type_paiement: 'echelonne' })] } });
        expect(await calculer(d)).toEqual([]);
    });
});

describe('Relances', () => {
    const R = (tenant_id: number, nom: string, o: object = {}) => ({ owner_id: 3, tenant_id, type: 'retard', nom, telephone: '+2290197123456', montant: 85000, jours: -18, periode: 'décembre 2026', a_verifier: null, ...o });
    const LISTE = [
        R(15, 'Koffi DOSSOU', { montant: 170000, jours: -48, periode: 'novembre à décembre 2026' }),
        R(12, 'Koffi AGBODJAN', { jours: -8, telephone: null, a_verifier: '5 000 FCFA reçus en trop les mois précédents' }),
        R(18, 'Aïcha TCHANÉ', { type: 'proche', jours: 5 }),
    ];
    const avec = (o: Record<string, any> = {}) => donnees({ '/relances?precedents=1': { relances: LISTE }, '/locataires/relances': { relances: [] }, ...o });
    const preparer = async (args: object = {}, d = avec()) => {
        const m = modele(['preparer_relances', args], 'Voici ce que je trouve.');
        const r = await poser('Prépare les relances', m, d);
        return { r, m, vu: JSON.parse(m.recus.at(-1)!.at(-1)!.content), lien: r.cartes[0]?.lien };
    };

    it('renvoie à la page Relances avec les locataires choisis, sans rien de nominatif envoyé au modèle', async () => {
        const { r, m, vu, lien } = await preparer();
        expect(lien).toBe('/dashboard/relances?type=retard&pour=15,12');
        expect(r.cartes[0]).toMatchObject({ titre: 'Relances · 2 locataires, en retard', action: 'Relire et envoyer', resume: [{ label: 'Total à réclamer', valeur: '255 000 FCFA' }] });
        expect(r.cartes[0]!.lignes[0]).toMatchObject({ titre: 'Koffi DOSSOU', valeur: '170 000 FCFA', detail: 'novembre à décembre 2026 · 48 jours de retard' });
        expect(vu).toMatchObject({ locataires_selectionnes: 2, total_a_reclamer: '255 000 FCFA', sans_numero_valide: 1 });
        expect(vu.locataires[1].a_verifier).toContain('reçus en trop');
        expect(JSON.stringify(m.recus)).not.toMatch(/dossou|agbodjan|koffi|97 ?12/i);
    });
    it('retard minimum, échéances proches, propriétaire, mois en cours seulement', async () => {
        expect((await preparer({ jours_de_retard_min: 11 })).lien).toBe('/dashboard/relances?type=retard&pour=15');
        expect((await preparer({ type: 'proche' })).lien).toBe('/dashboard/relances?type=proche&pour=18');
        expect((await preparer({ proprietaire: 'PROP_14' })).r.cartes).toEqual([]);
        const d = avec({ '/relances?precedents=0': { relances: [R(15, 'Koffi DOSSOU')] } });
        expect((await preparer({ mois_en_cours_seulement: true }, d)).lien).toBe('/dashboard/relances?type=retard&pour=15&mois=courant');
        expect((await preparer({ jours_de_retard_min: -2 })).vu.erreur).toBeTruthy();
    });
    it('dernière relance connue : signalée au modèle ; historique illisible : dit, pas « jamais »', async () => {
        const derniere = async (d: Record<string, any>) => (await preparer({}, d)).vu.locataires[0].derniere_relance;
        expect(await derniere(avec({ '/locataires/relances': { relances: [{ tenant_id: 15, created_at: new Date(2026, 11, 21, 9).toISOString() }] } }))).toBe('21/12/2026 (il y a 2 jours)');
        expect(await derniere(avec())).toBe('aucune relance enregistrée dans HopeGestion');
        expect(await derniere(avec({ '/locataires/relances': new ErreurApi(500) }))).toBe('historique indisponible');
    });
    it('paramètres facultatifs à null : acceptés, comme absents', async () => {
        expect((await preparer({ type: null, locataires: null, proprietaire: null, jours_de_retard_min: null, mois_en_cours_seulement: null })).vu.locataires_selectionnes).toBe(2);
        for (const { parametres: p } of definitions as any[]) for (const [nom, v] of Object.entries<any>(p.properties)) {
            if (!p.required.includes(nom)) { expect(v.type).toContain('null'); if (v.enum) expect(v.enum).toContain(null); }
        }
    });
    it('locataire demandé mais rien à réclamer : pas de carte, et le modèle le sait', async () => {
        const m = modele(['preparer_relances', { locataires: ['LOC_18'] }], 'La sélection est prête à être relue.', "LOC_18 n'a rien à régler.");
        const r = await poser('Relance Aïcha', m, avec({ '/relances?precedents=1': { relances: LISTE.slice(0, 2) } }));
        expect(r.cartes).toEqual([]);
        expect(JSON.parse(m.recus[1]!.at(-1)!.content)).toMatchObject({ locataires_selectionnes: 0, rien_a_reclamer: ['LOC_18'] });
        expect(r.texte).toBe("Aïcha TCHANÉ n'a rien à régler."); // la sélection inventée a été refusée
    });
    it('locataire demandé absent des retards mais à payer bientôt : bonne liste, et signalé', async () => {
        const { vu, lien } = await preparer({ locataires: ['LOC_18'] });
        expect(lien).toBe('/dashboard/relances?type=proche&pour=18');
        expect(vu.attention).toContain('échéance proche');
    });
    it('droit refusé : dit au modèle, aucune carte', async () => {
        const { r, vu } = await preparer({}, avec({ '/relances?precedents=1': new ErreurApi(403) }));
        expect(r.cartes).toEqual([]);
        expect(vu.erreur).toContain("n'a pas le droit");
    });
    it.each(["J'ai envoyé la relance.", 'Le message a été envoyé.', 'Les messages sont envoyés.'])('« %s » : refusé, rien ne part', async faux => {
        const m = modele(['preparer_relances', {}], faux, 'La sélection est prête à relire.');
        expect((await poser('Relance les retards', m, avec())).texte).toBe('La sélection est prête à relire.');
    });
    it.each(["Rien n'est envoyé.", "Le message n'a pas été envoyé.", 'Il est prêt à être envoyé.'])('« %s » : accepté', async juste => {
        const m = modele(['preparer_relances', {}], juste);
        expect((await poser('Relance les retards', m, avec())).texte).toBe(juste);
        expect(m.recus).toHaveLength(2);
    });
});

describe('Réponse complète', () => {
    it('calcule, vérifie et affiche les vrais noms, sans rien envoyer de nominatif', async () => {
        const m = modele(['loyers_du_mois', {}], 'LOC_15 doit 85 000 FCFA.');
        const r = await poser('Koffi DOSSOU a payé ?', m);
        expect(r).toMatchObject({ statut: 'ok', texte: 'Koffi DOSSOU doit 85 000 FCFA.', texteModele: 'LOC_15 doit 85 000 FCFA.', outils: ['loyers_du_mois'], jetonsEntree: 200 });
        expect(r.cartes[0]!.lignes).toEqual([expect.objectContaining({ titre: 'Koffi DOSSOU', valeur: '85 000 FCFA', ton: 'alerte' })]);
        expect(JSON.stringify(m.recus)).not.toMatch(/dossou|agbodjan|koffi|gede|tchan/i);
    });
    it('le mot « code » ne parvient jamais au gestionnaire, sans nouvel appel au modèle', async () => {
        const m = modele('Indiquez le nom du locataire ou le code concerné.');
        expect(await poser('Aide-moi', m)).toMatchObject({ statut: 'ok', texte: 'Indiquez le nom du locataire ou le nom concerné.' });
        expect(m.recus).toHaveLength(1);
        expect(sansMotCode('Codes : LOC_12')).toBe('Noms : LOC_12');
        expect(sansMotCode('Le Code foncier et le code postal, sans décodeur')).toBe('Le Code foncier et le code postal, sans décodeur');
    });
    it('chiffre inventé deux fois : jeté, et les données calculées sont montrées', async () => {
        const m = modele(['loyers_du_mois', {}], 'Il manque 123 456 FCFA.', 'Il manque 654 321 FCFA.');
        const r = await poser('Combien manque-t-il ?', m);
        expect(r.statut).toBe('refusee');
        expect(r.texte).not.toMatch(/\d/);
        expect(r.cartes).toHaveLength(1);
        expect(m.recus[2]!.at(-1)!.content).toContain('123456');
    });
    it('« aucun impayé » sans avoir consulté les données : refusé', async () => {
        expect((await poser('Des impayés ?', modele('Aucun loyer en retard.', 'Aucun loyer en retard.'))).statut).toBe('refusee');
    });
    it('données indisponibles : dit au modèle, jamais transformé en zéro', async () => {
        const m = modele(['bilan_financier', {}], 'Les données sont indisponibles.');
        const r = await poser('Bilan ?', m, donnees({ '/finances/stats?month=12&year=2026': new ErreurApi(500) }));
        expect(m.recus[1]!.at(-1)!.content).toContain('indisponibles');
        expect(r).toMatchObject({ statut: 'ok', cartes: [] });
    });
    it("sans annuaire complet, le modèle n'est pas appelé", async () => {
        const m = modele('Bonjour');
        expect((await poser('Koffi ?', m, donnees({ '/locataires': new ErreurApi(500) }))).statut).toBe('erreur');
        expect(m.recus).toHaveLength(0);
    });
    it('modèle en panne ou saturé : message clair', async () => {
        const r = await repondre({ question: 'Bonjour', historique: [], api: apiDe(donnees()), appeler: async () => { throw new ErreurModele('x', true); } });
        expect(r).toMatchObject({ statut: 'erreur' });
        expect(r.texte).toContain('trop de demandes');
    });
    it("un modèle qui boucle sur les outils s'arrête", async () => {
        const boucle = Array.from({ length: 9 }, () => ['loyers_du_mois', {}] as [string, object]);
        const m = modele(...boucle);
        expect((await poser('Loyers ?', m)).statut).toBe('refusee');
        expect(m.recus.length).toBeLessThanOrEqual(6);
    });
});
