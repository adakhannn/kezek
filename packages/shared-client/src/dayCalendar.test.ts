import { groupDayByMaster, masterDayEntries, parseElsewhereTimes } from './dayCalendar';

const staff = [
    { id: 's-1', full_name: 'Азамат', branch_id: 'br-1' },
    { id: 's-2', full_name: 'Бек', branch_id: 'br-2' },
];
const booking = (id: string, staff_id: string, start_at: string, branch_id = 'br-1', staff_name: string | null = null) => ({ id, staff_id, start_at, branch_id, staff_name });
const shape = (days: ReturnType<typeof groupDayByMaster<ReturnType<typeof booking>>>) => days.map((day) => [day.member.full_name, day.bookings.map((item) => item.id)]);

describe('groupDayByMaster', () => {
    test('every master of the list, with the bookings in the order of time', () => {
        const rows = [booking('b-2', 's-1', '2026-11-26T09:00:00+00:00'), booking('b-1', 's-1', '2026-11-26T10:00:00+06:00')];
        expect(shape(groupDayByMaster(staff, rows))).toEqual([['Азамат', ['b-1', 'b-2']], ['Бек', []]]);
    });

    test('a branch shows its own bookings, and a master of another branch who works there that day', () => {
        const rows = [booking('home', 's-2', '2026-11-26T04:00:00Z', 'br-2'), booking('moved', 's-2', '2026-11-26T09:00:00Z', 'br-1')];
        expect(shape(groupDayByMaster(staff, rows, 'br-1'))).toEqual([['Азамат', []], ['Бек', ['moved']]]);
        expect(shape(groupDayByMaster(staff, rows, 'br-2'))).toEqual([['Бек', ['home']]]);
    });

    test('the bookings of a master who is not in the list any more stay in the day', () => {
        const rows = [booking('b-1', 'gone', '2026-11-26T04:00:00Z', 'br-1', 'Нурбек'), booking('b-2', 'unknown', '2026-11-26T05:00:00Z')];
        expect(shape(groupDayByMaster(staff, rows))).toEqual([['Азамат', []], ['Бек', []], ['Нурбек', ['b-1']], ['—', ['b-2']]]);
        expect(shape(groupDayByMaster(staff, rows, 'br-2'))).toEqual([['Бек', []]]);
    });
});

test('the times in another business stand between the bookings of their master, in the order of time', () => {
    const times = parseElsewhereTimes([
        { staff_id: 's-1', start_at: '2026-11-26T11:30:00+06:00', end_at: '2026-11-26T12:00:00+06:00' },
        { staff_id: 's-2', start_at: '2026-11-26T05:00:00Z', end_at: '2026-11-26T06:00:00Z' }, { staff_id: 's-1', start_at: null }, null,
    ]);
    expect(times).toHaveLength(2);
    const rows = [booking('b-1', 's-1', '2026-11-26T05:00:00Z'), booking('b-2', 's-1', '2026-11-26T07:00:00Z')];
    expect(masterDayEntries('s-1', rows, times).map(({ booking: own }) => own?.id ?? 'elsewhere')).toEqual(['b-1', 'elsewhere', 'b-2']);
    expect(parseElsewhereTimes({ error: 'no' })).toEqual([]);
});
