// backend/services/ReceiptService.ts
// Quittances et reçus de loyer : le seul endroit qui les dessine (site, paiement en ligne, application mobile).
//
// « Quittance de loyer » atteste que la période est payée en totalité. Tout le reste (acompte, charges seules…)
// sort en « Reçu de paiement », pour ne pas libérer le locataire d'une somme encore due.

import PDFDocument from 'pdfkit';
import fs from 'fs-extra';
import path from 'path';
import crypto from 'crypto';
import pool from '../db/database';
import { avecProprietaire } from './RappelsLoyerService';
import { IdentiteAgence, identitePourProprietaire, logoEnBuffer } from './IdentiteAgenceService';
import { francsEnLettres } from '../utils/montantEnLettres';

const RECEIPTS_DIR = path.join(__dirname, '../../uploads/receipts');
fs.ensureDirSync(RECEIPTS_DIR);

type Db = { query: (sql: string, params?: any[]) => Promise<{ rows: any[] }> };

export interface DocumentLoyer {
    titre: 'Quittance de loyer' | 'Reçu de paiement';
    numero: string;
    /** « Décembre 2026 » ; vide si la période n'est pas un mois. */
    mois: string;
    emisLe: string;
    locataire: string;
    bailleur: string;
    logement: string;
    periode: string;
    phrase: string;
    lignes: [string, number][];
    total: number;
    /** « Payé par Mobile Money le 28 décembre 2026. » ; vide pour une quittance saisie à la main. */
    paiement: string;
    mention: string;
    gratuit: boolean;
}

// ── Mise en forme ─────────────────────────────────────────────────────────────

const MODES: Record<string, string> = {
    especes: 'en espèces', mobile_money: 'par Mobile Money', virement: 'par virement bancaire',
    cheque: 'par chèque', carte: 'par carte bancaire',
};
const LIBELLES: Record<string, string> = { charges: 'Charges locatives', caution: 'Caution', avance: 'Avance sur loyer' };
const MENTION_QUITTANCE = 'Cette quittance remplace tous les reçus déjà remis pour cette période. Elle ne concerne pas les autres mois.';
const MENTION_RECU = 'Ce reçu ne vaut pas quittance. La quittance est remise quand le loyer de la période est payé en totalité.';

// Les dates arrivent en texte « AAAA-MM-JJ » : aucun décalage possible selon le fuseau du serveur.
const enDate = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);
const majuscule = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const nomMois = (iso: string) => new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(enDate(iso));
export const jour = (iso: string) => `${enDate(iso).getUTCDate() === 1 ? '1er' : enDate(iso).getUTCDate()} ${nomMois(iso)}`;
const moisEntier = (iso: string) => {
    const d = enDate(iso);
    return `Du 1er au ${new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()} ${nomMois(iso)}`;
};
// Les espaces fines d'Intl n'existent pas dans la police Helvetica du PDF : elles s'afficheraient « / ».
export const fcfa = (n: number) => `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(n).replace(/[\u202F\u00A0]/g, ' ')} FCFA`;
const nombre = (v: unknown) => parseFloat(String(v ?? 0)) || 0;

// ── Service ───────────────────────────────────────────────────────────────────

class ReceiptService {
    /**
     * Crée le PDF d'un paiement et enregistre son lien.
     * `ownerId` : en production, le cloisonnement de la base cache le bail sans lui.
     */
    async generateReceipt(paymentId: number, ownerId?: number): Promise<string> {
        const faire = async (db: Db): Promise<string> => {
            const { doc, identite } = await this.duPaiement(db, paymentId);
            // Dossier servi par lien signé ; le nom reste aléatoire pour ne pas être devinable.
            const filename = `quittance_${paymentId}_${crypto.randomBytes(16).toString('hex')}.pdf`;
            await fs.writeFile(path.join(RECEIPTS_DIR, filename), await this.creerPdf(doc, identite));
            const url = `/uploads/receipts/${filename}`;
            await db.query('UPDATE payments SET quittance_url = $1 WHERE id = $2', [url, paymentId]);
            return url;
        };
        try {
            if (ownerId == null) return await faire(pool);
            const client = await pool.connect();
            try { return await avecProprietaire(client, ownerId, () => faire(client)); } finally { client.release(); }
        } catch (error) {
            console.error('[ReceiptService] Error generating receipt:', error);
            throw error;
        }
    }

    /** Contenu du document d'un paiement, avec l'en-tête de l'agence. */
    async duPaiement(db: Db, paymentId: number, agenceId: number | null = null): Promise<{ doc: DocumentLoyer; identite: IdentiteAgence }> {
        // Rang et cumul : ce paiement et ceux d'avant. Une échéance réglée en deux fois donne un reçu, puis une quittance.
        const memeMois = `COALESCE(p2.periode, p2.date_paiement) >= date_trunc('month', COALESCE(p.periode, p.date_paiement))
                      AND COALESCE(p2.periode, p2.date_paiement) < date_trunc('month', COALESCE(p.periode, p.date_paiement)) + INTERVAL '1 month'`;
        const r = await db.query(`
            SELECT p.id, p.montant, p.type, p.statut, p.mode_paiement, p.reference_transaction, p.loyer_du,
                   p.date_paiement::text AS date_paiement, p.periode::text AS periode, p.created_at::date::text AS cree_le,
                   ps.id AS schedule_id, ps.total_amount, ps.amount_paid, ps.status AS schedule_status, ps.statut AS schedule_statut,
                   ps.due_date::text AS due_date, v.rang, v.cumul, v.suivants,
                   l.owner_id, l.loyer_actuel, l.charges_mensuelles, l.frequence_paiement, l.type_contrat,
                   TRIM(CONCAT_WS(' ', t.prenoms, t.nom)) AS locataire,
                   COALESCE(NULLIF(TRIM(o.company_name), ''), TRIM(CONCAT_WS(' ', o.first_name, o.name))) AS bailleur,
                   lo.type AS lot_type, lo.ref_lot, lo.est_immeuble_entier, b.nom AS immeuble, b.quartier, b.ville,
                   ${this.sqlFormule('l.owner_id')} AS formule
              FROM payments p
              JOIN leases l ON l.id = p.lease_id
              JOIN tenants t ON t.id = l.tenant_id
              JOIN owners o ON o.id = l.owner_id
              LEFT JOIN lots lo ON lo.id = l.lot_id
              LEFT JOIN buildings b ON b.id = lo.building_id
              LEFT JOIN payment_schedules ps ON ps.id = p.schedule_id
              CROSS JOIN LATERAL (
                SELECT COUNT(*) FILTER (WHERE p2.id <= p.id) AS rang, COALESCE(SUM(p2.montant) FILTER (WHERE p2.id <= p.id), 0) AS cumul,
                       COUNT(*) FILTER (WHERE p2.id > p.id) AS suivants
                  FROM payments p2
                 WHERE p2.lease_id = p.lease_id AND COALESCE(p2.statut, 'valide') = 'valide'
                   AND CASE WHEN p.schedule_id IS NOT NULL THEN p2.schedule_id = p.schedule_id
                            ELSE p2.schedule_id IS NULL AND p2.type IS NOT DISTINCT FROM p.type AND ${memeMois} END) v
             WHERE p.id = $1`, [paymentId]);
        const l = r.rows[0];
        if (!l) throw Object.assign(new Error('Paiement introuvable ou accès refusé'), { statusCode: 404 });
        if (/annul|refus|rejet|[ée]chou|echec/i.test(l.statut || '')) {
            throw Object.assign(new Error("Ce paiement n'est pas validé : il n'a pas de quittance."), { statusCode: 409 });
        }
        return { doc: this.construire(l), identite: await identitePourProprietaire(db, l.owner_id, agenceId) };
    }

    /** Quittance saisie à la main : le contenu est celui que le gestionnaire a enregistré. */
    async deLaSaisie(db: Db, id: number, ownerId: number, agenceId: number | null): Promise<{ doc: DocumentLoyer; identite: IdentiteAgence }> {
        const r = await db.query(`
            SELECT q.*, q.date_emission::text AS emise_le, ${this.sqlFormule('q.owner_id')} AS formule
              FROM manual_quittances q WHERE q.id = $1 AND q.owner_id = $2`, [id, ownerId]);
        const q = r.rows[0];
        if (!q) throw Object.assign(new Error('Quittance introuvable ou accès refusé'), { statusCode: 404 });
        const doc: DocumentLoyer = {
            titre: 'Quittance de loyer', numero: q.numero || `QUI-MAN-${q.id}`, mois: '', emisLe: q.emise_le,
            locataire: q.locataire_name || '', bailleur: q.proprietaire_name || '', logement: q.bien || '', periode: majuscule(q.periode || ''),
            phrase: 'Le loyer de cette période a été payé en totalité.', lignes: [['Loyer', nombre(q.montant)]], total: nombre(q.montant),
            paiement: '', mention: MENTION_QUITTANCE, gratuit: q.formule === 'free',
        };
        return { doc, identite: await identitePourProprietaire(db, ownerId, agenceId) };
    }

    private sqlFormule(owner: string): string {
        return `COALESCE((SELECT pl.name FROM owner_user ou JOIN subscriptions s ON s.user_id = ou.user_id AND s.status = 'active'
                            JOIN plans pl ON pl.id = s.plan_id WHERE ou.owner_id = ${owner} AND ou.is_active
                           ORDER BY s.end_date DESC NULLS FIRST LIMIT 1), 'free')`;
    }

    /** Décide du type de document et de ses montants. Sans accès à la base : testé cas par cas. */
    construire(l: any): DocumentLoyer {
        const montant = nombre(l.montant), rang = parseInt(l.rang, 10) || 1, cumul = nombre(l.cumul) || montant;
        const type = l.type || 'loyer', vente = l.type_contrat === 'vente', loyer = nombre(l.loyer_du ?? l.loyer_actuel), charges = nombre(l.charges_mensuelles);
        const mensuel = !l.schedule_id || !l.frequence_paiement || /^mensuel/i.test(l.frequence_paiement);
        const ref = String((l.schedule_id ? l.due_date : l.periode) || l.date_paiement);
        const periode = mensuel ? moisEntier(ref) : `Échéance du ${jour(ref)}`;

        let quittance = false, reste = 0, total = montant, versements = 1;
        let lignes: [string, number][] = [[vente ? 'Échéance' : LIBELLES[type] || 'Loyer', montant]];

        if (l.schedule_id) {
            const du = nombre(l.total_amount), paye = nombre(l.amount_paid);
            // Même règle que FinanceService.paySchedule : deux colonnes de statut, ou le montant atteint.
            const soldee = l.schedule_status === 'paid' || l.schedule_statut === 'paye' || (du > 0 && paye >= du);
            // Seul le dernier versement donne la quittance : les précédents étaient des acomptes.
            if (soldee && du > 0 && !(parseInt(l.suivants, 10) > 0)) {
                quittance = !vente; total = du; versements = rang;
                const detail = charges > 0 && Math.abs(du - loyer - charges) < 1;
                lignes = vente ? [['Échéance', du]] : detail ? [['Loyer', loyer], ['Charges locatives', charges]] : [[charges > 0 ? 'Loyer et charges' : 'Loyer', du]];
            } else reste = Math.max(0, du - cumul);
        } else if (type === 'loyer' && !vente && loyer > 0) {
            const avant = cumul - montant;
            // Un paiement complet se suffit. Sinon il doit compléter les acomptes du même mois.
            const compte = montant >= loyer ? montant : avant < loyer && cumul >= loyer ? cumul : 0;
            if (compte) {
                quittance = true; total = compte; versements = compte === montant ? 1 : rang;
                const surplus = compte - loyer, partCharges = Math.min(surplus, charges);
                lignes = [['Loyer', loyer]];
                if (partCharges > 0) lignes.push(['Charges locatives', partCharges]);
                if (surplus - partCharges > 0) lignes.push(['Avance sur les loyers suivants', surplus - partCharges]);
            // Loyer du moment inconnu (anciens paiements) : il a pu changer depuis, on n'annonce pas de reste à payer.
            } else if (l.loyer_du != null && cumul < loyer) reste = loyer - cumul;
        }

        const avecCharges = lignes.some(([n, v]) => n === 'Loyer et charges' || (n === 'Charges locatives' && v >= charges));
        const phrase = quittance
            ? (avecCharges ? 'Le loyer et les charges de cette période ont été payés en totalité.' : 'Le loyer de cette période a été payé en totalité.')
            : reste > 0 ? `Ce paiement est un acompte. Il reste ${fcfa(reste)} à payer pour cette période.` : 'Nous avons bien reçu le paiement ci-dessous.';
        const mode = MODES[l.mode_paiement] || (l.mode_paiement ? `par ${String(l.mode_paiement).replace(/_/g, ' ')}` : '');
        const le = `${mode ? `${mode} ` : ''}le ${jour(l.date_paiement)}`;
        const reference = l.reference_transaction ? ` Référence : ${l.reference_transaction}.` : '';
        const logement = l.est_immeuble_entier ? l.immeuble : [[l.lot_type, l.ref_lot].filter(Boolean).join(' '), l.immeuble].filter(Boolean).join(', ');

        return {
            titre: quittance ? 'Quittance de loyer' : 'Reçu de paiement',
            // Même numéro que dans la liste du site (Quittances.tsx).
            numero: `QUI-${l.date_paiement.slice(0, 4)}-${String(l.id).padStart(3, '0')}`,
            mois: mensuel ? majuscule(nomMois(ref)) : '', emisLe: l.cree_le || l.date_paiement,
            locataire: l.locataire, bailleur: l.bailleur, logement: [logement, l.quartier, l.ville].filter(Boolean).join(', '), periode,
            phrase, lignes, total,
            paiement: `${versements > 1 ? `Payé en ${versements} versements, le dernier ${le}` : `Payé ${le}`}.${reference}`,
            mention: quittance ? MENTION_QUITTANCE : type === 'loyer' && !vente ? MENTION_RECU : '',
            gratuit: l.formule === 'free',
        };
    }

    /** Mise en page (modèle 2 « sobre », T-165). La hauteur des textes est mesurée : un nom long décale la suite, sans la recouvrir. */
    creerPdf(d: DocumentLoyer, a: IdentiteAgence): Promise<Buffer> {
        return new Promise((resolve, reject) => {
            const G = 56.7, L = 595.28 - 2 * G, D = G + L, demi = L / 2 + 14;
            const encre = '#1C2226', gris = '#4D565D', trait = '#C3C9CD';
            const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: `${d.titre} ${d.numero}`, Author: a.nom } });
            const morceaux: Buffer[] = [];
            doc.on('data', c => morceaux.push(c)); doc.on('end', () => resolve(Buffer.concat(morceaux))); doc.on('error', reject);
            /** Écrit un texte et renvoie l'ordonnée de sa fin. */
            const ecrire = (texte: string, x: number, y: number, o: { t?: number; gras?: boolean; c?: string; l?: number; droite?: boolean } = {}) => {
                const w = o.l ?? L;
                doc.font(o.gras ? 'Helvetica-Bold' : 'Helvetica').fontSize(o.t ?? 11).fillColor(o.c ?? encre);
                const opts = { width: w, lineGap: 2, align: (o.droite ? 'right' : 'left') as 'right' | 'left' };
                const h = doc.heightOfString(texte, opts);
                doc.text(texte, x, y, opts);
                return y + h;
            };
            const ligne = (y: number, c: string, e: number) => doc.moveTo(G, y).lineTo(D, y).lineWidth(e).strokeColor(c).stroke();
            try {
                // En-tête : sans logo, le nom de l'agence suffit.
                let x = G, basLogo = G;
                if (a.logo) {
                    const img = (doc as any).openImage(logoEnBuffer(a.logo)), k = Math.min(140 / img.width, 56 / img.height);
                    doc.image(img, G, G, { width: img.width * k, height: img.height * k });
                    x = G + img.width * k + 17; basLogo = G + img.height * k;
                }
                let taille = 21;
                doc.font('Helvetica-Bold');
                while (taille > 13 && doc.fontSize(taille).heightOfString(a.nom, { width: D - x }) > taille * 1.6) taille--;
                let y = ecrire(a.nom, x, G + (a.logo ? 3 : 0), { t: taille, gras: true, c: a.couleur, l: D - x }) + 3;
                const adresse = [a.adresse, a.ville && !a.adresse?.toLowerCase().includes(a.ville.toLowerCase()) ? a.ville : null].filter(Boolean).join(', ');
                for (const t of [adresse, [a.telephone, a.email].filter(Boolean).join('  ·  ')]) if (t) y = ecrire(t, x, y, { t: 9.5, c: gris, l: D - x });
                y = Math.max(y, basLogo) + 16;
                ligne(y, a.couleur, 0.8);

                y += 30;
                const bas = ecrire(d.titre, G, y, { t: 19, l: 290 });
                ecrire(`N° ${d.numero}\nÉmis${d.titre.startsWith('Q') ? 'e' : ''} le ${jour(d.emisLe)}`, G + 290, y + 6, { t: 9.5, c: gris, l: L - 290, droite: true });
                y = Math.max(d.mois ? ecrire(d.mois, G, bas + 1) : bas, y + 34) + 26;

                for (const [g, dr] of [[['Locataire', d.locataire], ['Bailleur', d.bailleur]], [['Logement', d.logement], ['Période', d.periode]]] as [string, string][][]) {
                    ecrire(g![0], G, y, { t: 9.5, c: gris }); ecrire(dr![0], G + demi, y, { t: 9.5, c: gris });
                    y = Math.max(ecrire(g![1] || 'Non renseigné', G, y + 14, { t: 11.5, l: demi - 20 }), ecrire(dr![1] || 'Non renseigné', G + demi, y + 14, { t: 11.5, l: L - demi })) + 15;
                }

                y = ecrire(d.phrase, G, y + 16) + 11;
                ligne(y, trait, 0.5);
                for (const [nom, valeur] of d.lignes) {
                    ecrire(nom, G + 14, y + 10, { l: 270 }); ecrire(fcfa(valeur), D - 164, y + 10, { l: 150, droite: true });
                    y += 32; ligne(y, trait, 0.5);
                }
                // Total : cadre fin, sans fond de couleur.
                y += 14;
                const lettres = francsEnLettres(d.total);
                doc.font('Helvetica').fontSize(9.5);
                const h = 40 + doc.heightOfString(lettres, { width: 290, lineGap: 2 });
                doc.rect(G, y, L, h).lineWidth(0.8).strokeColor('#3A434A').stroke();
                ecrire('Total reçu', G + 14, y + 13, { t: 11.5, gras: true, l: 200 });
                ecrire(lettres, G + 14, y + 30, { t: 9.5, c: gris, l: 290 });
                ecrire(fcfa(d.total), D - 174, y + h / 2 - 9, { t: 17, gras: true, l: 160, droite: true });
                y += h + 14;
                if (d.paiement) y = ecrire(d.paiement, G, y);

                y += 42;
                if (d.mention) ecrire(d.mention, G, y, { t: 9, c: gris, l: 204 });
                let s = ecrire(`Fait ${a.ville ? `à ${a.ville}, ` : ''}le ${jour(d.emisLe)}`, G + demi, y, { t: 10, l: L - demi }) + 2;
                s = ecrire(`Pour ${a.nom}`, G + demi, s, { t: 10, gras: true, l: L - demi }) + 2;
                ecrire('Signature et cachet', G + demi, s, { t: 9.5, c: gris, l: L - demi });

                if (d.gratuit) {
                    doc.font('Helvetica').fontSize(7.5).fillColor(gris).text('Document généré gratuitement via HopeGestion', G, 800, { width: L, align: 'center', lineBreak: false });
                }
                doc.end();
            } catch (e) { reject(e); }
        });
    }
}

export const receiptService = new ReceiptService();
