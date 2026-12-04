import { callTimedOut, clockTime, entryActions, minutesSince, parseQueueBoard, splitEntries, type QueueEntry } from '@/app/dashboard/bookings/components/walkInQueueModel';

const base = { booking_id: 'b', staff_id: 's', end_at: '2026-12-04T09:10:00Z', eta_start: null, position: null, called_at: null, serving_at: null, services: [] };
const entry = (id: string, status: QueueEntry['status'], start_at: string, joined_at = '2026-12-04T08:00:00Z'): QueueEntry =>
    ({ ...base, id, status, start_at, joined_at });

test('the current visit apart, the waiting ones in queue order (time, then who came first)', () => {
    const { current, waiting } = splitEntries([
        entry('late', 'waiting', '2026-12-04T10:00:00Z'),
        entry('now', 'serving', '2026-12-04T08:00:00Z'),
        entry('b', 'waiting', '2026-12-04T09:00:00Z', '2026-12-04T08:05:00Z'),
        entry('a', 'waiting', '2026-12-04T09:00:00Z', '2026-12-04T08:01:00Z'),
    ]);
    expect(current.map((e) => e.id)).toEqual(['now']);
    expect(waiting.map((e) => e.id)).toEqual(['a', 'b', 'late']);
});

test('actions follow the ticket state; masters have no «Убрать»', () => {
    expect(entryActions('waiting')).toEqual(['call', 'start', 'remove']);
    expect(entryActions('called')).toEqual(['start', 'skip', 'remove']);
    expect(entryActions('serving')).toEqual(['done', 'remove']);
    expect(entryActions('serving', false)).toEqual(['done']);
    expect(entryActions('done')).toEqual([]);
});

test('the call timer asks «Не подошёл?» only after the timeout, never for other states', () => {
    const now = Date.parse('2026-12-04T09:10:00Z');
    const called = { ...entry('c', 'called', '2026-12-04T09:00:00Z'), called_at: '2026-12-04T09:04:00Z' };
    expect(callTimedOut(called, 5, now)).toBe(true);
    expect(callTimedOut(called, 10, now)).toBe(false);
    expect(callTimedOut({ ...called, status: 'serving' }, 5, now)).toBe(false);
    expect(minutesSince(null, now)).toBe(0);
    expect(minutesSince('2026-12-04T09:20:00Z', now)).toBe(0);
});

test('times are shown in the business zone; an unknown board shape is refused', () => {
    expect(clockTime('2026-12-04T08:40:00Z', 'Asia/Bishkek')).toBe('14:40');
    expect(parseQueueBoard({ staff: [] })).toBeNull();
    expect(parseQueueBoard({ queue_day: 'd', settings: { mode: 'weird' }, staff: [{ staff_id: 's', name: 'n' }] }))
        .toEqual({ queue_day: 'd', settings: { mode: 'off' }, staff: [{ staff_id: 's', name: 'n', entries: [] }] });
});
