// backend/utils/inlineImages.ts
//
// Images « en ligne » (data:image/...;base64,...) stockées dans la base → fichiers dans uploads/.
//
// Pourquoi (T-129) : en production, les photos des propriétaires étaient enregistrées dans la
// colonne owners.photo sous forme de texte base64, de 0,6 à 2,6 Mo chacune. Chaque appel à la
// liste des propriétaires (pages Biens, Propriétaires, Baux, et l'application mobile) renvoyait
// donc environ 6,5 Mo, soit plus de 3 s d'attente. Une image doit être un fichier : la liste ne
// transporte qu'un lien de quelques dizaines d'octets, et le navigateur charge et met en cache
// l'image à part, seulement quand elle est affichée.
//
// Deux usages :
//  - persistInlineImage : à l'enregistrement, une image reçue en base64 est écrite en fichier et
//    remplacée par son lien (aucun client n'est refusé : web et mobile continuent de fonctionner).
//  - externalizeInlineImages : au démarrage, conversion des valeurs déjà en base. Idempotente :
//    elle ne touche que les valeurs qui commencent encore par « data:image/ ».

import path from 'path';
import fs from 'fs-extra';
import crypto from 'crypto';
import type { Pool } from 'pg';

// Même dossier que la route d'upload en stockage local (routes/uploadRoutes.ts) : ce fichier
// est au même niveau que routes/, en source (ts-node) comme une fois compilé (dist/).
const UPLOADS_ROOT = path.join(__dirname, '../../uploads');
// Tests : dossier temporaire, pour ne jamais écrire dans le vrai dossier uploads/
const uploadsRoot = () => process.env.INLINE_IMAGES_ROOT || UPLOADS_ROOT;

const DATA_URL = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i;

/** Vrai si la valeur est une image encodée dans le texte (data URL). */
export function isInlineImage(value: unknown): value is string {
    return typeof value === 'string' && value.startsWith('data:image/');
}

/**
 * Écrit une image data URL dans uploads/<folder>/ et renvoie son lien « /uploads/<folder>/<nom> ».
 * Nom = empreinte du contenu : la même image donne toujours le même fichier (pas de doublon,
 * et une conversion relancée après une interruption réécrit le même fichier).
 * Renvoie null si la valeur n'est pas une image base64 valide (format non pris en charge).
 */
export async function writeInlineImage(dataUrl: string, folder: string): Promise<string | null> {
    const m = DATA_URL.exec(dataUrl.trim());
    const format = m?.[1]?.toLowerCase();
    const payload = m?.[2];
    if (!format || !payload) return null;
    const buffer = Buffer.from(payload.replace(/\s/g, ''), 'base64');
    if (buffer.length === 0) return null;
    const ext = format === 'jpeg' ? 'jpg' : format;
    const name = `${crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 32)}.${ext}`;
    const dir = path.join(uploadsRoot(), folder);
    await fs.ensureDir(dir);
    const file = path.join(dir, name);
    if (!(await fs.pathExists(file))) await fs.writeFile(file, buffer);
    return `/uploads/${folder}/${name}`;
}

/**
 * À l'enregistrement : remplace une image base64 par le lien du fichier écrit.
 * Toute autre valeur (lien, vide, null) est renvoyée telle quelle. Une image base64 illisible
 * est abandonnée (null) plutôt que stockée : elle ne s'afficherait pas et alourdirait les listes.
 */
export async function persistInlineImage<T>(value: T, folder: string): Promise<T | string | null> {
    if (!isInlineImage(value)) return value;
    return writeInlineImage(value, folder);
}

// Colonnes texte susceptibles de contenir une image, et dossier de destination.
// properties : seul dossier public (photos d'annonces) ; les autres sont servis avec un lien signé.
const COLUMNS: { table: string; column: string; folder: string }[] = [
    { table: 'owners', column: 'photo', folder: 'avatars' },
    { table: 'owners', column: 'photo_url', folder: 'avatars' },
    { table: 'users', column: 'photo_url', folder: 'avatars' },
    { table: 'users', column: 'avatar_url', folder: 'avatars' },
    { table: 'tenants', column: 'photo_profil_url', folder: 'avatars' },
    { table: 'tenants', column: 'photo_piece_url', folder: 'documents' },
    { table: 'buildings', column: 'photo_url', folder: 'properties' },
];

/**
 * Convertit en fichiers les images base64 déjà présentes en base. Sans effet quand il n'y en a
 * plus (une requête légère par colonne). Ne lève jamais : un échec est journalisé et la valeur
 * d'origine reste en place, le site continue de fonctionner comme avant.
 */
export async function externalizeInlineImages(pool: Pick<Pool, 'query'>): Promise<number> {
    let converted = 0;
    for (const { table, column, folder } of COLUMNS) {
        try {
            const { rows } = await pool.query(
                `SELECT id, ${column} AS value FROM ${table} WHERE ${column} LIKE 'data:image/%'`
            );
            for (const row of rows) {
                const url = await writeInlineImage(row.value, folder);
                if (!url) {
                    console.warn(`[inlineImages] ${table}.${column} id=${row.id} : format d'image non pris en charge, laissé tel quel`);
                    continue;
                }
                // Condition sur l'ancienne valeur : une modification faite entre-temps n'est pas écrasée
                const upd = await pool.query(
                    `UPDATE ${table} SET ${column} = $1 WHERE id = $2 AND ${column} = $3`,
                    [url, row.id, row.value]
                );
                if (upd.rowCount) {
                    converted++;
                    console.log(`[inlineImages] ${table}.${column} id=${row.id} : ${Math.round(row.value.length / 1024)} Ko → ${url}`);
                }
            }
        } catch (err: any) {
            // Colonne absente sur une base ancienne, disque plein… : on passe à la suivante
            console.error(`[inlineImages] ${table}.${column} : conversion impossible —`, err.message);
        }
    }
    if (converted) console.log(`✅ [inlineImages] ${converted} image(s) déplacée(s) de la base vers des fichiers.`);
    return converted;
}

/**
 * Middleware : avant d'enregistrer, remplace dans req.body les champs image reçus en base64
 * par le lien du fichier écrit. Les routes n'ont rien d'autre à changer, et aucun client
 * (web, mobile, ancienne version) n'est refusé.
 */
export function inlineImagesToFiles(fields: string[], folder: string) {
    return async (req: { body?: any }, res: { status: (c: number) => { json: (b: unknown) => unknown } }, next: () => void) => {
        try {
            for (const field of fields) {
                if (req.body && isInlineImage(req.body[field])) {
                    req.body[field] = await writeInlineImage(req.body[field], folder);
                }
            }
            next();
        } catch (err: any) {
            console.error('[inlineImages] enregistrement de la photo impossible —', err.message);
            res.status(500).json({ message: "Erreur lors de l'enregistrement de la photo." });
        }
    };
}
