import { winningWeeks } from '@/lib/scheduling/model';

const week = (effective_from: string, revision: number) => ({ effective_from, revision });

describe('winningWeeks (the last save wins, 20261231340000)', () => {
    const today = '2026-12-18';

    test('of the weeks that have started the last saved is in force, not the latest start', () => {
        const older = week('2026-12-10', 1), newer = week('2026-12-01', 2);
        expect(winningWeeks([older, newer], today).current).toBe(newer);
        expect(winningWeeks([], today)).toEqual({ current: null, planned: [] });
    });

    test('a planned week takes over on its date unless a later save starts on or before it', () => {
        const now = week('2026-12-01', 1), february = week('2027-02-01', 2), march = week('2027-03-01', 3);
        expect(winningWeeks([march, now, february], today)).toEqual({ current: now, planned: [february, march] });
        // «С 1 февраля понедельник выходной», then «с сегодня понедельник рабочий»: February never takes over.
        const again = week(today, 4);
        expect(winningWeeks([now, february, again], today)).toEqual({ current: again, planned: [] });
        // Two weeks for one date: the one saved last.
        const second = week('2027-02-01', 5);
        expect(winningWeeks([now, february, second], today).planned).toEqual([second]);
    });
});
