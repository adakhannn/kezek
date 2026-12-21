import { DEFAULT_PERCENT_MASTER, DEFAULT_PERCENT_SALON, effectivePercentages, knownSharePercents } from '../index';

describe('default split and known percents (audit M17)', () => {
    test('one default, the staff column default, also used by the SQL mirror', () => {
        expect([DEFAULT_PERCENT_MASTER, DEFAULT_PERCENT_SALON]).toEqual([60, 40]);
        expect(effectivePercentages(null, undefined)).toEqual({ master: 60, salon: 40, sum: 100 });
    });

    test('the shift terms win, then the staff card; nothing known is null, not 60/40', () => {
        expect(knownSharePercents({ percent_master: 70, percent_salon: 30 }, 50, 50)).toEqual({ master: 70, salon: 30 });
        expect(knownSharePercents({ percent_master: null, percent_salon: null }, 50, 50)).toEqual({ master: 50, salon: 50 });
        expect(knownSharePercents(null, 0, 100)).toEqual({ master: 0, salon: 100 });
        expect(knownSharePercents(null, undefined, undefined)).toBeNull();
        expect(knownSharePercents({ percent_master: 70 }, null, 40)).toBeNull();
        expect(knownSharePercents(undefined, Number.NaN, 40)).toBeNull();
        expect(knownSharePercents(undefined, -1, 40)).toBeNull();
    });
});
