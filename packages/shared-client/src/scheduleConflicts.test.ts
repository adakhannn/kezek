import { conflictServiceNames, NOTHING_TO_DECIDE, readBookingsToDecide, readScheduleConflicts } from './scheduleConflicts';

const cut = { name_ru: 'Стрижка', name_ky: 'Чач кыркуу', name_en: 'Haircut' };
const color = { name_ru: 'Окрашивание', name_ky: null, name_en: null };

describe('readScheduleConflicts', () => {
    it('reads the list and the full count', () => {
        const { bookings, total } = readScheduleConflicts({
            ok: false, error: 'conflict', message: '…', total: 23,
            details: [{ id: 'b1', start_at: '2026-12-20T04:00:00Z', end_at: null, timezone: 'Asia/Bishkek', client_name: ' Айгуль ', staff_name: 'Азиз', services: [cut, color] }],
        });
        expect(total).toBe(23);
        expect(bookings).toEqual([{ id: 'b1', start_at: '2026-12-20T04:00:00Z', timezone: 'Asia/Bishkek', client_name: 'Айгуль', staff_name: 'Азиз', services: [cut, color] }]);
        expect(conflictServiceNames(bookings[0], 'ru')).toBe('Стрижка, Окрашивание');
        expect(conflictServiceNames(bookings[0], 'ky')).toBe('Чач кыркуу, Окрашивание');
        expect(conflictServiceNames(bookings[0], 'en')).toMatch(/^Haircut, \w+$/);
    });

    it('reads the old answer with times only, and an answer without a list', () => {
        const old = readScheduleConflicts({ details: [{ id: 'b1', start_at: '2026-12-20T04:00:00Z', end_at: '2026-12-20T05:00:00Z' }] });
        expect(old.total).toBe(1);
        expect(old.bookings[0]).toMatchObject({ client_name: null, staff_name: null, timezone: null, services: [] });
        expect(conflictServiceNames(old.bookings[0], 'ru')).toBe('');
        expect(readScheduleConflicts({ message: '…' })).toEqual({ bookings: [], total: 0 });
        expect(readScheduleConflicts({ total: 4 })).toEqual({ bookings: [], total: 4 });
    });

    it('ignores other refusals and broken rows', () => {
        expect(readScheduleConflicts({ details: { days: ['2026-12-20'] } })).toEqual({ bookings: [], total: 0 });
        expect(readScheduleConflicts({ details: [{ id: 'b1' }, { id: 'b2', start_at: 'x' }, null, 'text'] })).toEqual({ bookings: [], total: 0 });
        expect(readScheduleConflicts(null)).toEqual({ bookings: [], total: 0 });
    });
});

describe('«Нужно решить»', () => {
    const left = {
        id: 'b1', start_at: '2099-01-10T05:00:00Z', end_at: '2099-01-10T06:00:00Z', timezone: 'Asia/Bishkek', client_name: 'Айгуль', staff_name: 'Азиз',
        staff_id: 's1', branch_name: 'Центр', queue: false, can_move: true, services: [{ name_ru: 'Стрижка', name_ky: null, name_en: null }],
    };

    test('reads the bookings left to decide and the full count', () => {
        expect(readBookingsToDecide({ ok: true, bookings: [left], total: 23 })).toEqual({ bookings: [left], total: 23 });
    });

    test('a row without an id or a time is dropped; a move is offered only when the server says so', () => {
        const { bookings, total } = readBookingsToDecide({ bookings: [{ id: 'x' }, null, { id: 'b2', start_at: left.start_at, queue: true }] });
        expect(total).toBe(1);
        expect(bookings[0]).toMatchObject({ id: 'b2', end_at: null, staff_id: null, queue: true, can_move: false, services: [] });
    });

    test.each([null, 'x', {}, { bookings: 'x', total: -3 }])('%j is nothing to decide', (body) => {
        expect(readBookingsToDecide(body)).toEqual(NOTHING_TO_DECIDE);
    });
});
