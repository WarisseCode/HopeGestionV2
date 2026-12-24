/** Règles de la réservation en ligne (T-150) : téléphone et date d'entrée. */
import { normaliserTelephone, finTelephone, aujourdhuiBenin, dateEntreeValide } from '../../utils/reservationPublique';

describe('normaliserTelephone', () => {
    it.each([
        ['01 97 00 00 01', '+2290197000001'],
        ['97000001', '+2290197000001'],
        ['+229 97 00 00 01', '+2290197000001'],
        ['00229 01.97.00.00.01', '+2290197000001'],
        ['2290197000001', '+2290197000001'],
        ['+228 90 12 34 56', '+22890123456'],
        ['+33 6 12 34 56 78', '+33612345678'],
    ])('%s → %s', (saisie, attendu) => expect(normaliserTelephone(saisie)).toBe(attendu));

    it.each(['abc', '', '123', '0612345678', '+229 12', '+229 0297000001', '01970000011', '+0123456789', null, undefined])(
        'refuse %s', (saisie) => expect(normaliserTelephone(saisie)).toBeNull());

    it('reconnaît le même client quel que soit le format enregistré', () => {
        expect(finTelephone('+2290197000001')).toBe('97000001');
        expect(finTelephone('+33612345678')).toBe('33612345678');
    });
});

describe("date d'entrée", () => {
    const soir = new Date('2026-12-24T23:30:00Z'); // déjà le 25 au Bénin
    it('le jour est celui du Bénin', () => expect(aujourdhuiBenin(soir)).toBe('2026-12-25'));
    it.each([['2026-12-25', true], ['2027-12-25', true], ['2026-12-24', false], ['2027-12-26', false], ['2001-01-01', false]])(
        '%s → %s', (d, ok) => expect(dateEntreeValide(d, soir)).toBe(ok));
});
