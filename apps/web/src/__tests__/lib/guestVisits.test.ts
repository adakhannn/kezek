/** @jest-environment jsdom */
import { forgetGuestVisit, GUEST_VISITS_COOKIE, parseGuestVisits, rememberGuestVisit } from '@/lib/guestVisits';

const NOW = Date.parse('2026-12-08T09:00:00Z');
const DAY = 24 * 60 * 60_000;
const id = (n: number) => `0b7b0c1e-0000-4000-8000-00000000000${n}`;
const cookie = () => document.cookie.split('; ').find((part) => part.startsWith(`${GUEST_VISITS_COOKIE}=`))?.slice(GUEST_VISITS_COOKIE.length + 1);
const known = () => parseGuestVisits(cookie(), NOW).map((visit) => visit.id);

beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    document.cookie = `${GUEST_VISITS_COOKIE}=; path=/; max-age=0`;
});
afterEach(() => jest.useRealTimers());

test('a booking made here is remembered; one whose link was opened is not', () => {
    rememberGuestVisit({ id: id(1), endsAt: NOW + DAY }, false);
    expect(cookie()).toBeUndefined();
    rememberGuestVisit({ id: id(1).toUpperCase(), endsAt: NOW + DAY }, true);
    // Nothing but the id and the end: no name, no phone, no place.
    expect(cookie()).toBe(`${id(1)}~${(NOW + DAY) / 1000}`);
});

test('the server is asked to keep it as well: an iPhone would forget it in a week, and the visit may be later', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn(async () => ({ ok: true })) as unknown as typeof fetch;
    rememberGuestVisit({ id: id(1), endsAt: NOW + 20 * DAY }, true);
    for (let n = 0; n < 5; n += 1) await Promise.resolve();
    // Opened again: nothing has changed.
    rememberGuestVisit({ id: id(1), endsAt: NOW + 20 * DAY }, false);
    for (let n = 0; n < 5; n += 1) await Promise.resolve();
    expect(jest.mocked(global.fetch).mock.calls).toEqual([['/api/keep-cookies', { method: 'POST' }]]);
    global.fetch = originalFetch;
});

test('a visit that was moved moves here too, when it is opened', () => {
    rememberGuestVisit({ id: id(1), endsAt: NOW + DAY }, true);
    rememberGuestVisit({ id: id(1), endsAt: NOW + 20 * DAY }, false);
    expect(parseGuestVisits(cookie(), NOW)).toEqual([{ id: id(1), endsAt: NOW + 20 * DAY }]);
});

test('the last four are kept; one can be taken off, and after the last one only the mark is left that takes the copy away', () => {
    for (const n of [1, 2, 3, 4, 5]) rememberGuestVisit({ id: id(n), endsAt: NOW + n * DAY }, true);
    expect(known()).toEqual([2, 3, 4, 5].map(id));
    forgetGuestVisit(id(3).toUpperCase());
    expect(known()).toEqual([2, 4, 5].map(id));
    for (const n of [2, 4, 5]) forgetGuestVisit(id(n));
    expect(cookie()).toBe('-');
    expect(known()).toEqual([]);
});

test('what is long over or is not a visit is left out: a cookie can be written by anybody', () => {
    const ends = (days: number) => String((NOW + days * DAY) / 1000);
    const value = [`${id(1)}~${ends(-15)}`, `${id(2)}~${ends(-13)}`, `${id(3)}~x`, "1' or 1=1~99999999999", `${id(4)}`, ''].join('.');
    expect(parseGuestVisits(value, NOW)).toEqual([{ id: id(2), endsAt: NOW - 13 * DAY }]);
    for (const nothing of [undefined, '', '-']) expect(parseGuestVisits(nothing, NOW)).toEqual([]);
});
