import { readDayAhead } from '@/app/staff/finance/services/dayAhead';

/** Closing a shift ends the live queue and leaves the bookings by time: who is still ahead (docs/WALK_IN_QUEUE.md §4.8). */
const UNKNOWN = { waiting: 0, booked: 0, nextAt: null, unknown: true };
const ahead = { waiting: 3, booked_ahead: 2, next_booking_at: '2026-12-24T09:30:00+00:00' };
const fetchMock = jest.fn();
const answer = (data: unknown, ok = true) => fetchMock.mockResolvedValueOnce({ ok, json: async () => ({ ok, data }) });

beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
});

test('the owner asks about the master whose shift is closed', async () => {
    answer(ahead);
    expect(await readDayAhead('staff-1', null)).toEqual({ waiting: 3, booked: 2, nextAt: ahead.next_booking_at });
    expect(fetchMock.mock.calls[0][0]).toBe('/api/dashboard/queue/staff/staff-1');
});

test('the master reads it with the own queue, as the card they work under', async () => {
    answer({ staff: [{ entries: [], ahead }] });
    expect(await readDayAhead(undefined, 'staff-1')).toEqual({ waiting: 3, booked: 2, nextAt: ahead.next_booking_at });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/staff/queue');
    expect(JSON.stringify(init.headers)).toContain('staff-1');
});

test('an answer that cannot be read does not stand in the way of closing, but it is not «nobody is ahead»', async () => {
    answer(null, false);
    expect(await readDayAhead('staff-1', null)).toEqual(UNKNOWN);
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(await readDayAhead(undefined, null)).toEqual(UNKNOWN);
    answer({});
    expect(await readDayAhead(undefined, null)).toEqual(UNKNOWN);
});
