/**
 * Tests unitaires — ReceiptService : type de document, montants, période, PDF et nom de fichier.
 *
 * Règle la plus importante : « Quittance de loyer » seulement quand la période est entièrement payée. Un acompte
 * qui sortirait en quittance libérerait le locataire d'une somme encore due.
 */

jest.mock('../../db/database', () => ({
    __esModule: true,
    default: { query: jest.fn(), connect: jest.fn() },
}));

import fs from 'fs-extra';
import pool from '../../db/database';
import { receiptService, jour } from '../../services/ReceiptService';
import { COULEUR_DEFAUT, couleurLisible, erreurLogo } from '../../services/IdentiteAgenceService';
import { francsEnLettres, nombreEnLettres } from '../../utils/montantEnLettres';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** Ligne SQL de duPaiement : échéance de 185 000 soldée par 50 000 puis 135 000. */
const ligne = (o: Record<string, unknown> = {}) => ({
    id: 101, montant: '135000.00', type: 'loyer', statut: 'valide', mode_paiement: 'especes', reference_transaction: null, loyer_du: null,
    date_paiement: '2027-01-04', periode: null, cree_le: '2027-01-04', schedule_id: 12, total_amount: '185000.00', amount_paid: '185000.00',
    schedule_status: 'paid', schedule_statut: 'paye', due_date: '2026-12-05', rang: '2', cumul: '185000.00', suivants: '0',
    owner_id: 1, loyer_actuel: '180000.00', charges_mensuelles: '5000.00', frequence_paiement: null, type_contrat: 'location',
    locataire: 'Afi Dossou', bailleur: 'Paul Mensah', lot_type: 'Appartement', ref_lot: 'A1', est_immeuble_entier: false,
    immeuble: 'Résidence A', quartier: 'Zongo', ville: 'Bohicon', formule: 'pro', ...o,
});
const libre = (o: Record<string, unknown> = {}) => ligne({
    schedule_id: null, total_amount: null, amount_paid: null, schedule_status: null, schedule_statut: null, due_date: null,
    montant: '180000.00', cumul: '180000.00', rang: '1', loyer_du: '180000.00', ...o,
});
const identite = { nom: 'Agence Test', adresse: null, ville: null, telephone: null, email: null, couleur: COULEUR_DEFAUT, logo: null };

describe('ReceiptService — paiement lié à une échéance', () => {
    it('soldée en 2 versements : quittance du total, avec loyer et charges séparés', () => {
        const d = receiptService.construire(ligne());
        expect(d.titre).toBe('Quittance de loyer');
        expect(d.total).toBe(185000);
        expect(d.lignes).toEqual([['Loyer', 180000], ['Charges locatives', 5000]]);
        expect(d.paiement).toBe('Payé en 2 versements, le dernier en espèces le 4 janvier 2027.');
    });

    it("la période est celle de l'échéance, pas le mois du paiement", () => {
        const d = receiptService.construire(ligne());
        expect(d.periode).toBe('Du 1er au 31 décembre 2026');
        expect(d.mois).toBe('Décembre 2026');
    });

    it.each([
        ['status = paid seul', { schedule_statut: 'en_attente', amount_paid: '0.00' }],
        ['statut = paye seul', { schedule_status: 'pending', amount_paid: '0.00' }],
        ['montant atteint seul', { schedule_status: 'pending', schedule_statut: 'en_attente' }],
    ])('soldée selon la règle à deux colonnes : %s', (_l, o) => {
        expect(receiptService.construire(ligne(o)).total).toBe(185000);
    });

    it('acompte : reçu du seul montant versé, avec le reste à payer', () => {
        const d = receiptService.construire(ligne({ montant: '50000', cumul: '50000', amount_paid: '50000', rang: '1', schedule_status: 'partial', schedule_statut: 'partiel' }));
        expect(d.titre).toBe('Reçu de paiement');
        expect(d.total).toBe(50000);
        expect(d.phrase).toContain('Il reste 135 000 FCFA');
        expect(d.mention).toContain('ne vaut pas quittance');
    });

    it("premier versement d'une échéance soldée depuis : reste un reçu", () => {
        const d = receiptService.construire(ligne({ montant: '50000', cumul: '50000', rang: '1', suivants: '1' }));
        expect(d.titre).toBe('Reçu de paiement');
        expect(d.phrase).toContain('135 000 FCFA');
    });

    it('échéance de vente : jamais de quittance de loyer', () => {
        const d = receiptService.construire(ligne({ type_contrat: 'vente' }));
        expect(d.titre).toBe('Reçu de paiement');
        expect(d.lignes).toEqual([['Échéance', 185000]]);
    });

    it('échéance hebdomadaire : date de l\'échéance, pas un mois entier', () => {
        expect(receiptService.construire(ligne({ frequence_paiement: 'hebdomadaire' })).periode).toBe('Échéance du 5 décembre 2026');
    });
});

describe('ReceiptService — paiement sans échéance', () => {
    it('loyer complet : quittance du mois choisi', () => {
        const d = receiptService.construire(libre({ periode: '2026-12-01' }));
        expect(d.titre).toBe('Quittance de loyer');
        expect(d.periode).toBe('Du 1er au 31 décembre 2026');
        expect(d.phrase).toBe('Le loyer de cette période a été payé en totalité.');
    });

    it('sans mois choisi (anciens paiements) : mois du paiement', () => {
        expect(receiptService.construire(libre()).mois).toBe('Janvier 2027');
    });

    it('acompte, puis solde : reçu puis quittance', () => {
        const un = receiptService.construire(libre({ montant: '80000', cumul: '80000' }));
        expect(un.titre).toBe('Reçu de paiement');
        expect(un.phrase).toContain('100 000 FCFA');
        const deux = receiptService.construire(libre({ montant: '100000', cumul: '180000', rang: '2' }));
        expect(deux.titre).toBe('Quittance de loyer');
        expect(deux.total).toBe(180000);
    });

    it('loyer, charges et surplus : le surplus est une avance', () => {
        expect(receiptService.construire(libre({ montant: '200000', cumul: '200000' })).lignes)
            .toEqual([['Loyer', 180000], ['Charges locatives', 5000], ['Avance sur les loyers suivants', 15000]]);
    });

    it('ancien paiement inférieur au loyer actuel : reçu, sans inventer un reste à payer', () => {
        const d = receiptService.construire(libre({ montant: '150000', cumul: '150000', loyer_du: null }));
        expect(d.titre).toBe('Reçu de paiement');
        expect(d.phrase).not.toContain('reste');
    });

    it.each([['charges', 'Charges locatives'], ['caution', 'Caution']])('%s : reçu, jamais quittance', (type, libelle) => {
        const d = receiptService.construire(libre({ type }));
        expect(d.titre).toBe('Reçu de paiement');
        expect(d.lignes[0]![0]).toBe(libelle);
    });

    it('le mode de paiement et la référence sont ceux du paiement', () => {
        expect(receiptService.construire(libre({ mode_paiement: 'mobile_money', reference_transaction: 'MM-9' })).paiement)
            .toBe('Payé par Mobile Money le 4 janvier 2027. Référence : MM-9.');
    });
});

describe('ReceiptService — PDF et fichier', () => {
    it.each([['sans logo', null], ['avec logo', PNG]])('crée un PDF %s, sur une page', async (_l, logo) => {
        const pdf = await receiptService.creerPdf(receiptService.construire(ligne()), { ...identite, logo });
        expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
        expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1);
    });

    it('nom de fichier aléatoire, enregistré sur le paiement', async () => {
        jest.spyOn(fs, 'writeFile').mockImplementation(async () => undefined);
        const q = pool.query as jest.Mock;
        q.mockResolvedValueOnce({ rows: [ligne()] }).mockResolvedValueOnce({ rows: [{ compte: 'Agence Test' }] }).mockResolvedValueOnce({ rows: [] });
        const url = await receiptService.generateReceipt(101);
        expect(url).toMatch(/^\/uploads\/receipts\/quittance_101_[0-9a-f]{32}\.pdf$/);
        const [sql, params] = q.mock.calls[q.mock.calls.length - 1];
        expect(String(sql)).toMatch(/UPDATE payments SET quittance_url/);
        expect(params[0]).toBe(url);
    });

    it("avec un propriétaire : son contexte est posé avant de lire le paiement", async () => {
        jest.spyOn(fs, 'writeFile').mockImplementation(async () => undefined);
        const appels: string[] = [];
        const client = { release: jest.fn(), query: jest.fn(async (sql: string) => {
            appels.push(sql);
            return { rows: /FROM payments p\s/.test(sql) ? [ligne()] : /owner_user/.test(sql) ? [{ compte: 'Agence Test' }] : [] };
        }) };
        (pool.connect as jest.Mock).mockResolvedValueOnce(client);
        await receiptService.generateReceipt(101, 1);
        expect(appels[1]).toContain('app.current_owner_id');
        expect(client.release).toHaveBeenCalled();
    });

    it('paiement annulé : pas de document', async () => {
        await expect(receiptService.duPaiement({ query: async () => ({ rows: [ligne({ statut: 'annule' })] }) }, 101)).rejects.toMatchObject({ statusCode: 409 });
    });
});

describe('Outils de la quittance', () => {
    it.each([
        [21, 'vingt et un'], [71, 'soixante et onze'], [80, 'quatre-vingts'], [81, 'quatre-vingt-un'], [91, 'quatre-vingt-onze'], [99, 'quatre-vingt-dix-neuf'],
        [200, 'deux cents'], [201, 'deux cent un'], [1000, 'mille'], [80000, 'quatre-vingt mille'], [200000, 'deux cent mille'],
        [88725, 'quatre-vingt-huit mille sept cent vingt-cinq'], [2300000, 'deux millions trois cent mille'], [200000000, 'deux cents millions'],
    ])('%i en lettres', (n, attendu) => expect(nombreEnLettres(n)).toBe(attendu));

    it('« de » seulement après un million rond', () => {
        expect(francsEnLettres(2000000)).toBe('Deux millions de francs CFA');
        expect(francsEnLettres(85000)).toBe('Quatre-vingt-cinq mille francs CFA');
    });

    it('premier du mois', () => expect(jour('2026-12-01')).toBe('1er décembre 2026'));

    it('couleur trop claire refusée', () => {
        expect(couleurLisible(COULEUR_DEFAUT)).toBe(true);
        expect(couleurLisible('#FFE066')).toBe(false);
    });

    it('logo : PNG lisible seulement, et pas une image géante', () => {
        expect(erreurLogo(PNG)).toBeNull();
        expect(erreurLogo('data:image/svg+xml;base64,PHN2Zz4=')).not.toBeNull();
        expect(erreurLogo('data:image/png;base64,' + Buffer.from('pas une image, mais assez longue pour passer').toString('base64'))).not.toBeNull();
        const geant = Buffer.from(PNG.split(',')[1]!, 'base64');
        geant.writeUInt32BE(50000, 16);
        expect(erreurLogo('data:image/png;base64,' + geant.toString('base64'))).toContain('trop grand');
    });
});
