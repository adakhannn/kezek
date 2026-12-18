import type { BookingToDecide } from './scheduleConflicts';
import { cellsToDecide, mondayOf, readTeamWeek, shiftTeamWeek, teamCellKey, teamCellState, teamDayEditable, teamDaySpan, type TeamDay } from './teamWeek';

const day = (extra: Partial<TeamDay> = {}): TeamDay => ({
    date: '2026-12-21', branch_id: 'b1', tz: 'Asia/Bishkek', source: 'week', intervals: [], breaks: [], ...extra,
});

describe('the team week', () => {
    it('reads the answer of the API and leaves out what it cannot read', () => {
        const week = readTeamWeek({
            today: '2026-12-18', timezone: 'Asia/Bishkek', from: '2026-12-14', to: '2026-12-20', dates: ['2026-12-14', 'soon'],
            branches: [{ id: 'b1', name: 'Центр' }, null], daysOffSettings: true,
            staff: [
                { id: 's1', name: ' Айгуль ', branchId: 'b1', revision: 7, scheduleSet: true, days: [
                    { date: '2026-12-14', source: 'absence', time_off_kind: 'day_off', intervals: [], breaks: [] },
                    { date: '2026-12-15', source: 'week', branch_closed: true, branch_closed_until: '2026-12-16', branch_closed_note: ' ' },
                    { date: 'x' },
                ] },
                { name: 'no id' },
            ],
        });
        expect(week?.dates).toEqual(['2026-12-14']);
        expect(week?.branches).toEqual([{ id: 'b1', name: 'Центр' }]);
        expect(week?.daysOffSettings).toBe(true);
        expect(week?.staff).toHaveLength(1);
        expect(week?.staff[0]).toMatchObject({ id: 's1', name: 'Айгуль', revision: 7, scheduleSet: true });
        expect(week?.staff[0].days).toEqual([
            { date: '2026-12-14', branch_id: null, tz: 'Asia/Bishkek', source: 'absence', intervals: [], breaks: [], time_off_kind: 'day_off' },
            { date: '2026-12-15', branch_id: null, tz: 'Asia/Bishkek', source: 'week', intervals: [], breaks: [], branch_closed: true, branch_closed_until: '2026-12-16', branch_closed_note: null },
        ]);
        expect(readTeamWeek(null)).toBeNull();
        expect(readTeamWeek({ from: '2026-12-14' })).toBeNull();
    });

    it('says what a cell is in the order of the day', () => {
        expect(teamCellState(day({ source: 'absence' }))).toBe('not_working');
        expect(teamCellState(day({ source: 'absence', time_off_kind: 'day_off' }))).toBe('off');
        expect(teamCellState(day({ source: 'absence', branch_closed: true }))).toBe('not_working');
        expect(teamCellState(day({ branch_closed: true, intervals: [] }))).toBe('closed');
        expect(teamCellState(day({ intervals: [{ start: '10:00', end: '19:00' }] }))).toBe('works');
        expect(teamCellState(day({ source: 'unconfigured' }))).toBe('unset');
        expect(teamCellState(day({ source: 'day' }))).toBe('off');
    });

    it('opens only today or later, not under a closed branch', () => {
        expect(teamDayEditable(day(), '2026-12-21')).toBe(true);
        expect(teamDayEditable(day(), '2026-12-22')).toBe(false);
        expect(teamDayEditable(day({ branch_closed: true }), '2026-12-20')).toBe(false);
    });

    it('spans the working hours of a day', () => {
        expect(teamDaySpan(day({ intervals: [{ start: '10:00', end: '13:00' }, { start: '14:00', end: '19:00' }] }))).toEqual({ start: '10:00', end: '19:00' });
        expect(teamDaySpan(day())).toBeNull();
    });

    it('finds the Monday of a week and moves by days', () => {
        expect(mondayOf('2026-12-18')).toBe('2026-12-14');
        expect(mondayOf('2026-12-20')).toBe('2026-12-14');
        expect(mondayOf('2026-12-14')).toBe('2026-12-14');
        expect(shiftTeamWeek('2026-12-28', 7)).toBe('2027-01-04');
    });

    it('outlines the cells of bookings to decide by the business date', () => {
        const booking = (id: string, start: string, staff: string | null): BookingToDecide => ({
            id, start_at: start, timezone: null, client_name: null, staff_name: null, services: [], end_at: null, staff_id: staff, branch_name: null, queue: false, can_move: true,
        });
        // 20:00 UTC on the 20th is 02:00 on the 21st in Bishkek.
        const cells = cellsToDecide([booking('a', '2026-12-20T20:00:00Z', 's1'), booking('b', '2026-12-21T05:00:00Z', 's1'), booking('c', '2026-12-21T05:00:00Z', null)], 'Asia/Bishkek');
        expect(cells.get(teamCellKey('s1', '2026-12-21'))).toBe(2);
        expect(cells.size).toBe(1);
    });
});
