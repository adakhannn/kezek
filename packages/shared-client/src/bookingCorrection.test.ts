import { correctionNotes, isCorrectable, parseVisitAmount } from './bookingCorrection';
import type { BookingCorrectionResultDto } from './types';

const result = (over: Partial<BookingCorrectionResultDto> = {}): BookingCorrectionResultDto => ({
    booking_id: 'b-1', status: 'no_show', applied: false, already: false, until: '2026-12-24T10:00:00Z', money: 'none', benefit: null, line: null, sum: null, shift: null, ...over,
});
const line = { amount: 1200, discount: 0, tips: 0, consumables: 0, payment_method: 'cash', restored: false };
const kinds = (over: Partial<BookingCorrectionResultDto>) => correctionNotes(result(over), 'ru').map((note) => note.kind);

describe('what correcting a status changes', () => {
    test('the visit leaves the shift with its tips, or enters it', () => {
        expect(correctionNotes(result({ money: 'moved', line: { ...line, tips: 100 } }), 'ru')).toEqual([{ kind: 'money_out', amount: 1200 }, { kind: 'tips_out', amount: 100 }]);
        expect(correctionNotes(result({ status: 'paid', money: 'moved', line }), 'ru')).toEqual([{ kind: 'money_in', amount: 1200 }]);
    });

    test('a visit that a correction took out returns as it was; its tips return at another price too', () => {
        expect(correctionNotes(result({ status: 'paid', money: 'moved', line: { ...line, tips: 100, restored: true } }), 'ru')).toEqual([{ kind: 'money_back', amount: 1200 }, { kind: 'tips_back', amount: 100 }]);
        expect(kinds({ status: 'paid', money: 'moved', line: { ...line, tips: 100 } })).toEqual(['money_in', 'tips_back']);
    });

    test('no money moves: entered by hand, an open shift, or none at all', () => {
        expect(kinds({ status: 'paid', money: 'entered' })).toEqual(['entered']);
        expect(kinds({ status: 'paid', money: 'to_enter' })).toEqual(['to_enter']);
        expect(kinds({})).toEqual(['status_only']);
    });

    test('a package visit or a promotion goes back or is used, by its name in the language of the reader', () => {
        const benefit = { kind: 'package', name_ru: 'Пять стрижек', name_ky: null, name_en: 'Five cuts' } as const;
        expect(correctionNotes(result({ benefit }), 'en')[1]).toEqual({ kind: 'package_back', name: 'Five cuts' });
        expect(correctionNotes(result({ benefit }), 'ky')[1]).toEqual({ kind: 'package_back', name: 'Пять стрижек' });
        expect(kinds({ status: 'paid', benefit })).toEqual(['status_only', 'package_used']);
        expect(kinds({ benefit: { ...benefit, kind: 'promotion' } })).toEqual(['status_only', 'promotion_undone']);
        expect(kinds({ status: 'paid', benefit: { ...benefit, kind: 'promotion' } })).toEqual(['status_only', 'promotion_used']);
    });
});

test('the price of a visit as people type it', () => {
    expect(['1 200', '1200,50', ' 0 ', '1\u00a0200.5'].map(parseVisitAmount)).toEqual([1200, 1200.5, 0, 1200.5]);
    expect(['', '-5', '12.345', '1e3', 'abc', '100000001'].map(parseVisitAmount)).toEqual([null, null, null, null, null, null]);
});

test('the day of correction ends', () => {
    const now = new Date('2026-12-23T10:00:00Z');
    expect(isCorrectable('2026-12-23T10:00:01Z', now)).toBe(true);
    for (const until of ['2026-12-23T10:00:00Z', null, undefined]) expect(isCorrectable(until, now)).toBe(false);
});
