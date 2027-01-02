import {
    AHEAD_UNKNOWN, bookingsAround, callNextOutcome, canReturnToQueue, mainQueueAction, nextInQueue, NOTHING_AHEAD, parseStaffDayAhead, queueConflictKind, queueTicketActions, queueToldBy,
    shownDelay,
} from './queueBoard';

const NOW = Date.parse('2026-12-24T09:00:00Z');
const ticket = (id: string, status: string, fits_today?: boolean) => ({ id, status, ...(fits_today === undefined ? {} : { fits_today }) });
const at = (time: string) => `2026-12-24T${time}:00Z`;

test('the next one is the first who still fits today, then whoever waits', () => {
    expect(nextInQueue([ticket('a', 'serving'), ticket('b', 'waiting', false), ticket('c', 'waiting', true)])?.id).toBe('c');
    expect(nextInQueue([ticket('b', 'waiting', false), ticket('d', 'waiting', false)])?.id).toBe('b');
    // An older server says nothing about the end of the day.
    expect(nextInQueue([ticket('b', 'waiting'), ticket('c', 'waiting')])?.id).toBe('b');
    expect(nextInQueue([ticket('a', 'serving')])).toBeNull();
});

test('one big button: finish and call, call, or none while somebody is on the way', () => {
    expect(mainQueueAction([ticket('a', 'serving'), ticket('b', 'waiting')])).toEqual({ finishId: 'a', next: ticket('b', 'waiting') });
    expect(mainQueueAction([ticket('b', 'waiting')])).toEqual({ finishId: null, next: ticket('b', 'waiting') });
    expect(mainQueueAction([ticket('a', 'serving'), ticket('b', 'called'), ticket('c', 'waiting')])).toBeNull();
    expect(mainQueueAction([ticket('a', 'serving')])).toBeNull();
});

test('the big button says what it did, not what was asked for', () => {
    const answer = (status: string | null, changed = true) => ({ changed, entry: status ? { status } : null });
    expect(callNextOutcome(answer('called'), false)).toBe('called');
    expect(callNextOutcome(answer('called'), true)).toBe('finishedAndCalled');
    // The next one has left meanwhile: only the visit before is over.
    expect(callNextOutcome(answer('done'), true)).toBe('finished');
    // A second tap, or somebody was faster.
    expect(callNextOutcome(answer('called', false), false)).toBe('behind');
    expect(callNextOutcome(answer('left', false), true)).toBe('behind');
    expect(callNextOutcome(answer(null), true)).toBe('behind');
});

test('the buttons of a ticket: the master has no «Убрать»', () => {
    expect(queueTicketActions('waiting', true)).toEqual(['call', 'start', 'remove']);
    expect(queueTicketActions('waiting', false)).toEqual(['call', 'start', 'skip']);
    expect(queueTicketActions('called', true)).toEqual(['start', 'done', 'skip', 'remove']);
    expect(queueTicketActions('called', false)).toEqual(['start', 'done', 'skip']);
    expect(queueTicketActions('serving', true)).toEqual(['done', 'remove']);
    expect(queueTicketActions('serving', false)).toEqual(['done']);
    expect(queueTicketActions('skipped', true)).toEqual([]);
});

test('a delay is said from five minutes', () => {
    expect([shownDelay(null), shownDelay(undefined), shownDelay(4), shownDelay(5), shownDelay(12.7)]).toEqual([null, null, null, 5, 12]);
});

test('«Вернуть в очередь» works until its hour is over', () => {
    expect(canReturnToQueue({ return_until: at('09:01') }, NOW)).toBe(true);
    expect(canReturnToQueue({ return_until: at('09:00') }, NOW)).toBe(false);
    expect(canReturnToQueue({ return_until: null }, NOW)).toBe(false);
    expect(canReturnToQueue({}, NOW)).toBe(false);
});

test('the booking by time that is going on and the next one', () => {
    const first = { start_at: at('08:30'), end_at: at('09:30') };
    const second = { start_at: at('10:00'), end_at: at('10:30') };
    expect(bookingsAround([first, second], NOW)).toEqual({ current: first, next: second });
    expect(bookingsAround([{ start_at: at('08:00'), end_at: at('09:00') }, second], NOW)).toEqual({ current: null, next: second });
    expect(bookingsAround(undefined, NOW)).toEqual({ current: null, next: null });
});

test('how the client hears that it is their turn; an older server does not say', () => {
    expect([queueToldBy('app'), queueToldBy('telegram'), queueToldBy('none')]).toEqual(['app', 'telegram', 'none']);
    expect([queueToldBy(null), queueToldBy(undefined), queueToldBy('sms')]).toEqual([null, null, null]);
});

test('who is still ahead of a master today; an answer that cannot be read is not «nobody»', () => {
    expect(parseStaffDayAhead({ waiting: 2, booked_ahead: 3, next_booking_at: at('14:30') })).toEqual({ waiting: 2, booked: 3, nextAt: at('14:30') });
    expect(parseStaffDayAhead({ waiting: 1, booked_ahead: 0, next_booking_at: null })).toEqual({ waiting: 1, booked: 0, nextAt: null });
    expect(parseStaffDayAhead({ waiting: 0, booked_ahead: 0, next_booking_at: null, serving: 0 })).toEqual(NOTHING_AHEAD);
    expect(parseStaffDayAhead({ waiting: 0, booked_ahead: 0, next_booking_at: null, serving: 1 })).toEqual({ ...NOTHING_AHEAD, serving: true });
    for (const unread of [null, undefined, 'x', [], {}, { waiting: 1 }, { waiting: '2', booked_ahead: 0 }, { waiting: 1, booked_ahead: 2, next_booking_at: 'soon' }]) {
        expect(parseStaffDayAhead(unread)).toEqual(AHEAD_UNKNOWN);
    }
    expect(AHEAD_UNKNOWN).toEqual({ ...NOTHING_AHEAD, unknown: true });
});

test('what a visit goes on over', () => {
    const booking = { booking_id: 'b', start_at: at('08:30'), end_at: at('09:30') };
    expect(queueConflictKind({ ...booking, walk_in: true, kind: 'current' }, NOW)).toBe('queue');
    expect(queueConflictKind({ ...booking, kind: 'upcoming' }, NOW)).toBe('upcoming');
    expect(queueConflictKind(booking, NOW)).toBe('current');
    expect(queueConflictKind({ ...booking, start_at: at('09:15') }, NOW)).toBe('upcoming');
});
