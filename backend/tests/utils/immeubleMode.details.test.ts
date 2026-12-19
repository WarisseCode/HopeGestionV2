/**
 * Détails libres d'un bien (migration 071) : nettoyage avant enregistrement et
 * libellés affichés sur la page « Biens disponibles ».
 */
import { normalizeDetails, detailLabels, isDetailSupplementaire } from '../../utils/immeubleMode';

describe('normalizeDetails', () => {
    it('retire les espaces, ignore les lignes vides et les doublons (sans tenir compte de la casse)', () => {
        expect(normalizeDetails([
            { label: ' Garage ', valeur: ' 2 places ' },
            { label: '' },
            { label: 'GARAGE', valeur: '3 places' },
            { label: 'Entretien', valeur: '  ' },
            'texte',
            null,
        ])).toEqual([{ label: 'Garage', valeur: '2 places' }, { label: 'Entretien' }]);
    });

    it('lit une colonne JSONB sérialisée ; valeur illisible → liste vide', () => {
        expect(normalizeDetails('[{"label":"Piscine"}]')).toEqual([{ label: 'Piscine' }]);
        expect(normalizeDetails('pas du json')).toEqual([]);
        expect(normalizeDetails(null)).toEqual([]);
    });

    it('20 détails au plus', () => {
        const many = Array.from({ length: 25 }, (_, i) => ({ label: `D${i}` }));
        expect(normalizeDetails(many)).toHaveLength(20);
    });
});

describe('isDetailSupplementaire', () => {
    it.each([
        [{ label: 'Garage' }, true],
        [{ label: 'Garage', valeur: null }, true],
        [{ label: '   ' }, false],
        [{ label: 'x'.repeat(61) }, false],
        [{ label: 'Garage', valeur: 'x'.repeat(121) }, false],
        [{ label: 'Garage', valeur: 3 }, false],
        [['Garage'], false],
    ])('%j → %s', (value, expected) => {
        expect(isDetailSupplementaire(value)).toBe(expected);
    });
});

describe('detailLabels', () => {
    it('« Nom : valeur », ou le nom seul', () => {
        expect(detailLabels([{ label: 'Garage', valeur: '2 places' }, { label: 'Entretien' }]))
            .toEqual(['Garage : 2 places', 'Entretien']);
    });
});
