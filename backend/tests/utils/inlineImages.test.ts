// Images base64 stockées en base → fichiers (T-129)
import os from 'os';
import path from 'path';
import fs from 'fs-extra';
import { isInlineImage, writeInlineImage, persistInlineImage, externalizeInlineImages, inlineImagesToFiles } from '../../utils/inlineImages';

// PNG 1×1 valide
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const DATA_URL = `data:image/png;base64,${PNG_B64}`;

let root: string;
beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'inline-img-'));
    process.env.INLINE_IMAGES_ROOT = root;
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
    delete process.env.INLINE_IMAGES_ROOT;
    await fs.remove(root);
    jest.restoreAllMocks();
});

describe('isInlineImage', () => {
    it('reconnaît une image data URL, pas un lien', () => {
        expect(isInlineImage(DATA_URL)).toBe(true);
        expect(isInlineImage('/uploads/avatars/a.png')).toBe(false);
        expect(isInlineImage(null)).toBe(false);
        expect(isInlineImage('')).toBe(false);
    });
});

describe('writeInlineImage', () => {
    it('écrit le fichier décodé et renvoie son lien', async () => {
        const url = await writeInlineImage(DATA_URL, 'avatars');
        expect(url).toMatch(/^\/uploads\/avatars\/[0-9a-f]{32}\.png$/);
        const written = await fs.readFile(path.join(root, url!.replace('/uploads/', '')));
        expect(written.equals(Buffer.from(PNG_B64, 'base64'))).toBe(true);
    });

    it('même image → même fichier (pas de doublon)', async () => {
        const a = await writeInlineImage(DATA_URL, 'avatars');
        const b = await writeInlineImage(DATA_URL, 'avatars');
        expect(a).toBe(b);
        expect(await fs.readdir(path.join(root, 'avatars'))).toHaveLength(1);
    });

    it('jpeg → extension .jpg', async () => {
        expect(await writeInlineImage(`data:image/jpeg;base64,${PNG_B64}`, 'avatars')).toMatch(/\.jpg$/);
    });

    it('refuse un format non image ou un contenu invalide', async () => {
        expect(await writeInlineImage('data:image/svg+xml;base64,PHN2Zz4=', 'avatars')).toBeNull();
        expect(await writeInlineImage('data:image/png;base64,', 'avatars')).toBeNull();
        expect(await writeInlineImage('data:image/png;base64,<script>', 'avatars')).toBeNull();
    });
});

describe('persistInlineImage', () => {
    it('laisse passer les liens et les valeurs vides', async () => {
        expect(await persistInlineImage('/uploads/avatars/x.png', 'avatars')).toBe('/uploads/avatars/x.png');
        expect(await persistInlineImage(null, 'avatars')).toBeNull();
        expect(await persistInlineImage('', 'avatars')).toBe('');
    });
    it('convertit une image base64', async () => {
        expect(await persistInlineImage(DATA_URL, 'avatars')).toMatch(/^\/uploads\/avatars\//);
    });
});

describe('externalizeInlineImages', () => {
    it('convertit les valeurs base64, avec une mise à jour conditionnée à l’ancienne valeur', async () => {
        const query = jest.fn(async (sql: string) => {
            if (sql.startsWith('SELECT') && sql.includes('FROM owners') && sql.includes(' photo AS')) {
                return { rows: [{ id: 4, value: DATA_URL }] };
            }
            if (sql.startsWith('UPDATE')) return { rowCount: 1, rows: [] };
            return { rows: [] };
        });
        const n = await externalizeInlineImages({ query } as any);
        expect(n).toBe(1);
        const update = query.mock.calls.find(([sql]) => sql.startsWith('UPDATE'))!;
        expect(update[0]).toBe('UPDATE owners SET photo = $1 WHERE id = $2 AND photo = $3');
        expect((update as any)[1]).toEqual([expect.stringMatching(/^\/uploads\/avatars\/[0-9a-f]{32}\.png$/), 4, DATA_URL]);
    });

    it('ne compte pas une ligne modifiée entre-temps', async () => {
        const query = jest.fn(async (sql: string) => {
            if (sql.startsWith('SELECT') && sql.includes('FROM owners') && sql.includes(' photo AS')) {
                return { rows: [{ id: 4, value: DATA_URL }] };
            }
            if (sql.startsWith('UPDATE')) return { rowCount: 0, rows: [] };
            return { rows: [] };
        });
        expect(await externalizeInlineImages({ query } as any)).toBe(0);
    });

    it('ne lève jamais : une colonne en erreur est ignorée', async () => {
        const query = jest.fn(async () => { throw new Error('column does not exist'); });
        await expect(externalizeInlineImages({ query } as any)).resolves.toBe(0);
    });
});

describe('inlineImagesToFiles (middleware)', () => {
    it('remplace les champs base64 du corps de la requête', async () => {
        const req = { body: { photo: DATA_URL, photo_url: '/uploads/avatars/deja.png', nom: 'X' } };
        const next = jest.fn();
        await inlineImagesToFiles(['photo', 'photo_url'], 'avatars')(req, { status: jest.fn() } as any, next);
        expect(next).toHaveBeenCalled();
        expect(req.body.photo).toMatch(/^\/uploads\/avatars\/[0-9a-f]{32}\.png$/);
        expect(req.body.photo_url).toBe('/uploads/avatars/deja.png');
    });
});
