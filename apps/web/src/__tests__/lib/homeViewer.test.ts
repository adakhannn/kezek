/** What the home page knows about the person who opened it (lib/homeViewer): their nearest visit and their favorites. */
import { cookies } from 'next/headers';

import { favoritesEnabled } from '@/lib/favorites/favoritesConfig';
import { callFavorite } from '@/lib/favorites/favoritesService';
import { loadGuestVisit, loadHomeFavorites, loadHomeVisit } from '@/lib/homeViewer';
import { logWarn } from '@/lib/log';
import type { ShellViewer } from '@/lib/shellViewer';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';
import { readClientEntries } from '@/lib/walkInQueue/walkInQueueService';

jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('next/headers', () => ({ cookies: jest.fn() }));
jest.mock('@/lib/favorites/favoritesConfig', () => ({ favoritesEnabled: jest.fn() }));
jest.mock('@/lib/favorites/favoritesService', () => ({ callFavorite: jest.fn() }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/walkInQueue/walkInQueueService', () => ({ readClientEntries: jest.fn() }));

const NOW = new Date('2026-12-08T09:00:00Z');
const GUEST: ShellViewer = { status: 'anonymous' };
const CLIENT = {
    status: 'signed-in', userId: 'client-1', accountLabel: 'Айгуль', reminder: null,
    roles: { hasDashboard: false, hasStaff: false, hasAdministrator: false, hasCabinet: true, hasAdmin: false },
} satisfies ShellViewer;
const dayOf = (n: number) => `2026-12-${String(8 + n).padStart(2, '0')}`;
const id = (n: number) => `0b7b0c1e-0000-4000-8000-00000000000${n}`;

const booking = (n: number, extra: Record<string, unknown> = {}) => ({
    id: id(n), status: 'confirmed', source: 'web', start_at: `${dayOf(n)}T10:30:00Z`, staff: [{ full_name: 'Азамат' }],
    branch: { address: 'Ош, улица Ленина, 205', lat: null, lon: null }, business: { name: 'Нур Студия', tz: 'Asia/Bishkek' }, ...extra,
});
const receipt = (n: number, extra: Record<string, unknown> = {}) => ({
    id: id(n), status: 'confirmed', start_at: `${dayOf(n)}T10:30:00Z`, end_at: `${dayOf(n)}T11:30:00Z`, tz: 'Asia/Bishkek', staff_name: 'Азамат',
    salon: { name: 'Нур Студия', slug: 'nur', branch: { name: 'Центр', address: 'Ош, улица Ленина, 205', lat: 40.51, lon: 72.8 } }, ...extra,
});
const entry = {
    id: 'e1', status: 'waiting', booking_id: id(9), staff_id: 's1', start_at: '2026-12-08T09:40:00Z', end_at: '2026-12-08T10:10:00Z', joined_at: '2026-12-08T08:50:00Z',
    services: [], business: { name: 'Алтынай', slug: 'alt', tz: 'Asia/Bishkek' }, branch: { name: 'Центр', address: 'Ош, улица Навои, 18' }, staff: { id: 's1', name: 'Азамат' },
};

function setup({ bookings = [] as unknown[], bookingsError = null as unknown, receipts = {} as Record<string, unknown>, cookie = undefined as string | undefined, closed = [] as string[], entries = [] as unknown[] } = {}) {
    const chain: Record<string, unknown> = {};
    const asked = jest.fn();
    for (const method of ['select', 'eq', 'in', 'gte', 'order']) chain[method] = (...args: unknown[]) => { asked(method, ...args); return chain; };
    chain.limit = async () => ({ data: bookingsError ? null : bookings, error: bookingsError });
    const rpc = jest.fn(async (_name: string, { p_id }: { p_id: string }) => ({ data: receipts[p_id] ? [receipts[p_id]] : [], error: null }));
    (createSupabaseServerClient as jest.Mock).mockResolvedValue({ from: () => chain, rpc });
    (getServiceClient as jest.Mock).mockReturnValue({ rpc: async (_name: string, { p_booking_id }: { p_booking_id: string }) => ({ data: closed.includes(p_booking_id), error: null }) });
    (cookies as jest.Mock).mockResolvedValue({ get: () => (cookie ? { value: cookie } : undefined) });
    (readClientEntries as jest.Mock).mockResolvedValue({ ok: true, data: entries });
    return { asked, rpc };
}
const remembered = (...numbers: number[]) => numbers.map((n) => `${id(n)}~${Date.parse('2026-12-20T00:00:00Z') / 1000}`).join('.');

beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: NOW, doNotFake: ['queueMicrotask', 'nextTick'] });
});
afterEach(() => jest.useRealTimers());

describe('a signed-in client', () => {
    test('sees the nearest own booking, never the estimated one of a queue', async () => {
        const { asked } = setup({ bookings: [booking(0, { source: 'walk_in' }), booking(1), booking(2)] });
        await expect(loadHomeVisit(CLIENT)).resolves.toEqual({
            kind: 'booking', id: id(1), status: 'confirmed', startAt: '2026-12-09T10:30:00Z', tz: 'Asia/Bishkek', place: 'Нур Студия', master: 'Азамат',
            address: 'Ош, улица Ленина, 205', directions: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent('Ош, улица Ленина, 205')}`, guest: false,
        });
        expect(asked).toHaveBeenCalledWith('eq', 'client_id', 'client-1');
        expect(asked).toHaveBeenCalledWith('gte', 'end_at', NOW.toISOString());
        expect(asked).toHaveBeenCalledWith('in', 'status', ['hold', 'confirmed']);
    });

    test('the place in a queue comes before a booking', async () => {
        setup({ bookings: [booking(1)], entries: [{ ...entry, status: 'done' }, entry] });
        await expect(loadHomeVisit(CLIENT)).resolves.toMatchObject({ kind: 'queue', entry: { id: 'e1', status: 'waiting' }, directions: expect.stringContaining(encodeURIComponent('улица Навои')) });
    });

    test.each([[{ status: 'hold' }, 'hold'], [{}, 'dayClosed'], [{ start_at: '2026-12-08T08:30:00Z' }, 'confirmed']])(
        'the state is said as it is: %j → %s', async (extra, status) => {
            // The day of the booking is closed under it; a visit that has begun waits for nothing.
            setup({ bookings: [booking(1, extra)], closed: [id(1)] });
            await expect(loadHomeVisit(CLIENT)).resolves.toMatchObject({ status });
        },
    );

    test('without a booking of their own: the one made in this browser before signing in', async () => {
        setup({ cookie: remembered(1), receipts: { [id(1)]: receipt(1) } });
        await expect(loadHomeVisit(CLIENT)).resolves.toMatchObject({ kind: 'booking', id: id(1), guest: true });
    });

    test('a failed or late reading leaves the page without the visit', async () => {
        setup({ bookingsError: new Error('down') });
        await expect(loadHomeVisit(CLIENT)).resolves.toBeNull();
        expect(logWarn).toHaveBeenCalledWith('Home', 'The nearest booking is unavailable', expect.any(Error));

        setup({ bookings: [booking(1)] });
        (readClientEntries as jest.Mock).mockReturnValue(new Promise(() => undefined));
        const visit = loadHomeVisit(CLIENT);
        await jest.advanceTimersByTimeAsync(2_000);
        await expect(visit).resolves.toMatchObject({ kind: 'booking' });
    });
});

describe('a guest', () => {
    test('sees the nearest visit booked in this browser: neither a cancelled one nor one that is over', async () => {
        const { rpc } = setup({
            cookie: remembered(3, 2, 1, 4),
            receipts: { [id(1)]: receipt(1, { status: 'cancelled' }), [id(2)]: receipt(2), [id(3)]: receipt(3), [id(4)]: receipt(4, { start_at: '2026-12-08T07:00:00Z', end_at: '2026-12-08T08:00:00Z' }) },
        });
        await expect(loadHomeVisit(GUEST)).resolves.toMatchObject({
            id: id(2), guest: true, place: 'Нур Студия', master: 'Азамат', address: 'Ош, улица Ленина, 205', directions: expect.stringContaining('40.51%2C72.8'),
        });
        // By the receipt that the link of the booking opens, not by a table.
        expect(rpc.mock.calls.every(([name]) => name === 'booking_receipt_public')).toBe(true);
    });

    test('nothing is asked without a visit, and a crafted cookie asks for nothing', async () => {
        const { rpc } = setup({ cookie: 'x~1.../../etc~99999999999' });
        await expect(loadGuestVisit()).resolves.toBeNull();
        expect(rpc).not.toHaveBeenCalled();
    });
});

describe('favorites', () => {
    test('the saved branches of a signed-in client while the feature is on', async () => {
        setup();
        (favoritesEnabled as jest.Mock).mockReturnValue(true);
        (callFavorite as jest.Mock).mockResolvedValue({ ok: true, data: { branchIds: ['b1'] } });
        await expect(loadHomeFavorites(CLIENT)).resolves.toEqual(['b1']);
        await expect(loadHomeFavorites(GUEST)).resolves.toEqual([]);
        (callFavorite as jest.Mock).mockResolvedValue({ ok: false });
        await expect(loadHomeFavorites(CLIENT)).resolves.toEqual([]);
        (favoritesEnabled as jest.Mock).mockReturnValue(false);
        await expect(loadHomeFavorites(CLIENT)).resolves.toEqual([]);
        expect(callFavorite).toHaveBeenCalledTimes(2);
    });
});
