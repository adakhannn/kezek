/** What the home page knows about the person who opened it (lib/homeViewer): their nearest visit and their favorites. */
import { cookies } from 'next/headers';

import { favoritesEnabled } from '@/lib/favorites/favoritesConfig';
import { loadGuestVisit, loadHomeViewer } from '@/lib/homeViewer';
import { logError, logWarn } from '@/lib/log';
import { getShellViewer } from '@/lib/shellViewer';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';
import { getViewerAtHand } from '@/lib/viewerAtHand';

jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('next/headers', () => ({ cookies: jest.fn() }));
jest.mock('@/lib/favorites/favoritesConfig', () => ({ favoritesEnabled: jest.fn() }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/shellViewer', () => ({ getShellViewer: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/viewerAtHand', () => ({ getViewerAtHand: jest.fn() }));

const NOW = new Date('2026-12-08T09:00:00Z');
const [CLIENT, STRANGER] = [1, 2].map((n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`);
const dayOf = (n: number) => `2026-12-${String(8 + n).padStart(2, '0')}`;
const id = (n: number) => `0b7b0c1e-0000-4000-8000-00000000000${n}`;

/** The nearest booking as viewer_home() tells it. */
const booking = (n: number, extra: Record<string, unknown> = {}) => ({
    id: id(n), status: 'confirmed', start_at: `${dayOf(n)}T10:30:00+00:00`, place: 'Нур Студия', tz: 'Asia/Bishkek', master: 'Азамат',
    address: 'Ош, улица Ленина, 205', lat: null, lon: null, day_closed: false, ...extra,
});
/** The answer of viewer_home(). */
const home = (extra: Record<string, unknown> = {}) => ({ user_id: CLIENT, favorites: [], queue: [], visit: null, ...extra });
const receipt = (n: number, extra: Record<string, unknown> = {}) => ({
    id: id(n), status: 'confirmed', start_at: `${dayOf(n)}T10:30:00Z`, end_at: `${dayOf(n)}T11:30:00Z`, tz: 'Asia/Bishkek', staff_name: 'Азамат',
    salon: { name: 'Нур Студия', slug: 'nur', branch: { name: 'Центр', address: 'Ош, улица Ленина, 205', lat: 40.51, lon: 72.8 } }, ...extra,
});
const entry = {
    id: 'e1', status: 'waiting', booking_id: id(9), staff_id: 's1', start_at: '2026-12-08T09:40:00Z', end_at: '2026-12-08T10:10:00Z', joined_at: '2026-12-08T08:50:00Z',
    services: [], business: { name: 'Алтынай', slug: 'alt', tz: 'Asia/Bishkek' }, branch: { name: 'Центр', address: 'Ош, улица Навои, 18' }, staff: { id: 's1', name: 'Азамат' },
};

/**
 * `who` is signed in; `claimed` is the account that the token of the session names before anybody has checked it. `own` answers viewer_home().
 */
function setup({ who = CLIENT as string | null, claimed = who, own = async () => home() as unknown, receipts = {} as Record<string, unknown>, cookie = undefined as string | undefined, closed = [] as string[] } = {}) {
    const token = claimed && `h.${Buffer.from(JSON.stringify({ sub: claimed })).toString('base64url')}.s`;
    const auth = {
        getUser: jest.fn(async () => ({ data: { user: who ? { id: who } : null }, error: null })),
        getSession: async () => ({ data: { session: token ? { access_token: token } : null }, error: null }),
    };
    const rpc = jest.fn(async (name: string, args?: { p_id: string }) => {
        if (name === 'viewer_home') return own().then((data) => ({ data, error: null }), (error: unknown) => ({ data: null, error }));
        return { data: receipts[args!.p_id] ? [receipts[args!.p_id]] : [], error: null };
    });
    (createSupabaseServerClient as jest.Mock).mockResolvedValue({ rpc, auth });
    (getServiceClient as jest.Mock).mockReturnValue({ rpc: async (_name: string, { p_booking_id }: { p_booking_id: string }) => ({ data: closed.includes(p_booking_id), error: null }) });
    (cookies as jest.Mock).mockResolvedValue({ get: (name: string) => (cookie && name === 'kezek_guest_visit' ? { value: cookie } : undefined) });
    (getShellViewer as jest.Mock).mockResolvedValue({ status: who ? 'signed-in' : 'anonymous' });
    (getViewerAtHand as jest.Mock).mockResolvedValue({ memory: null });
    return { asked: () => rpc.mock.calls.filter(([name]) => name === 'viewer_home').length, rpc, auth };
}
const loadVisit = () => loadHomeViewer().visit;
const after = <T>(ms: number, value: T) => new Promise<T>((resolve) => { setTimeout(() => resolve(value), ms); });
const remembered = (...numbers: number[]) => numbers.map((n) => `${id(n)}~${Date.parse('2026-12-20T00:00:00Z') / 1000}`).join('.');

beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: NOW, doNotFake: ['queueMicrotask', 'nextTick'] });
});
afterEach(() => jest.useRealTimers());

describe('a signed-in client', () => {
    // Which booking is the nearest is decided by the database: scripts/sql/probe-viewer.sql.
    test('sees their nearest booking', async () => {
        setup({ own: async () => home({ visit: booking(1) }) });
        await expect(loadVisit()).resolves.toEqual({
            kind: 'booking', id: id(1), status: 'confirmed', startAt: '2026-12-09T10:30:00+00:00', tz: 'Asia/Bishkek', place: 'Нур Студия', master: 'Азамат',
            address: 'Ош, улица Ленина, 205', directions: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent('Ош, улица Ленина, 205')}`, guest: false,
        });
        setup({ own: async () => home({ visit: booking(1, { lat: 40.51, lon: 72.8 }) }) });
        await expect(loadVisit()).resolves.toMatchObject({ directions: expect.stringContaining('40.51%2C72.8') });
    });

    test('the place in a queue comes before a booking', async () => {
        setup({ own: async () => home({ visit: booking(1), queue: [{ ...entry, status: 'done' }, entry] }) });
        await expect(loadVisit()).resolves.toMatchObject({ kind: 'queue', entry: { id: 'e1', status: 'waiting' }, directions: expect.stringContaining(encodeURIComponent('улица Навои')) });
        setup({ own: async () => home({ visit: booking(1), queue: [{ ...entry, status: 'done' }] }) });
        await expect(loadVisit()).resolves.toMatchObject({ kind: 'booking' });
    });

    test.each([[{ status: 'hold' }, 'hold'], [{}, 'confirmed'], [{ day_closed: true }, 'dayClosed']])('the state is said as it is: %j → %s', async (extra, status) => {
        setup({ own: async () => home({ visit: booking(1, extra) }) });
        await expect(loadVisit()).resolves.toMatchObject({ status });
    });

    test('without a booking of their own: the one made in this browser before signing in', async () => {
        setup({ cookie: remembered(1), receipts: { [id(1)]: receipt(1) } });
        await expect(loadVisit()).resolves.toMatchObject({ kind: 'booking', id: id(1), guest: true });
    });

    test('the page waits once and asks one question: the visit and the favorites are read while it is checked who this is', async () => {
        (favoritesEnabled as jest.Mock).mockReturnValue(true);
        const { auth, asked } = setup({ own: async () => home({ visit: booking(1), favorites: ['b1'] }) });
        let checked: () => void = () => {};
        auth.getUser.mockReturnValue(new Promise((resolve) => { checked = () => resolve({ data: { user: { id: CLIENT } }, error: null }); }));
        const { visit, favorites } = loadHomeViewer();
        await jest.advanceTimersByTimeAsync(0);
        expect(asked()).toBe(1);
        checked();
        await expect(visit).resolves.toMatchObject({ kind: 'booking' });
        await expect(favorites).resolves.toEqual(['b1']);
        expect(asked()).toBe(1);
    });

    test('what was read for another account is never shown', async () => {
        const strangers = home({ user_id: STRANGER, queue: [entry], visit: booking(1) });
        const answers = [strangers, home()];
        const { asked } = setup({ claimed: STRANGER, own: async () => answers.shift() });
        await expect(loadVisit()).resolves.toBeNull();
        expect(asked()).toBe(2);

        // The session has been ended: nobody is signed in.
        setup({ who: null, claimed: STRANGER, own: async () => strangers });
        await expect(loadVisit()).resolves.toBeNull();

        // An answer about somebody else is no answer, whatever the token said.
        setup({ own: async () => strangers });
        await expect(loadVisit()).resolves.toBeUndefined();
    });

    // B-105: every question asked at once waits for the database to wake up, and the page waits for its header in any case.
    test('the header itself took two seconds: a visit known a moment after it is still shown', async () => {
        setup({ own: () => after(3_800, home({ queue: [entry] })) });
        (getShellViewer as jest.Mock).mockReturnValue(after(1_900, { status: 'signed-in' }));
        const visit = loadVisit();
        await jest.advanceTimersByTimeAsync(3_800);
        await expect(visit).resolves.toMatchObject({ kind: 'queue' });
        expect(logWarn).not.toHaveBeenCalled();
        expect(jest.getTimerCount()).toBe(0);

        const given = jest.fn();
        setup({ own: () => new Promise(() => undefined) });
        (getShellViewer as jest.Mock).mockReturnValue(after(1_900, { status: 'signed-in' }));
        void loadVisit().then(given);
        await jest.advanceTimersByTimeAsync(3_800);
        expect(given).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(200);
        expect(given).toHaveBeenCalledWith(undefined);
    });

    test('the booking of this browser may be of somebody else: it does not stand for a visit that could not be read', async () => {
        const guest = { cookie: remembered(1), receipts: { [id(1)]: receipt(1) } };
        setup({ ...guest, own: async () => { throw new Error('down'); } });
        await expect(loadVisit()).resolves.toBeUndefined();

        // Supabase Auth is busy: nobody knows who this is, so nothing that was read ahead is shown either.
        const { auth } = setup({ ...guest, own: async () => home({ visit: booking(2) }) });
        auth.getUser.mockResolvedValue({ data: { user: null }, error: Object.assign(new Error('busy'), { status: 429 }) } as never);
        await expect(loadVisit()).resolves.toBeUndefined();
        // A session that is over is another matter: this is a guest.
        auth.getUser.mockResolvedValue({ data: { user: null }, error: Object.assign(new Error('gone'), { status: 403 }) } as never);
        await expect(loadVisit()).resolves.toMatchObject({ id: id(1), guest: true });
    });

    test('a failed or late reading leaves the page without the visit and the favorites, and nobody waits for it twice', async () => {
        (favoritesEnabled as jest.Mock).mockReturnValue(true);
        const failed = setup({ own: async () => { throw new Error('down'); } });
        const page = loadHomeViewer();
        await expect(page.visit).resolves.toBeUndefined();
        await expect(page.favorites).resolves.toEqual([]);
        expect(failed.asked()).toBe(1);
        // Nobody would tell us that the visits are gone from the page. A database that is slow is another matter, and so is one that refuses an ended session.
        expect(jest.mocked(logError).mock.calls).toEqual([['Home', 'What the person has here is unavailable', expect.any(Error)]]);
        setup({ who: null, claimed: CLIENT, own: async () => { throw new Error('USER_SESSION_REVOKED'); } });
        await expect(loadVisit()).resolves.toBeNull();
        expect(logWarn).toHaveBeenCalledWith('Home', 'What the person has here is unavailable', expect.any(Error));

        const late = setup({ own: () => new Promise(() => undefined) });
        const slow = loadHomeViewer();
        await jest.advanceTimersByTimeAsync(2_000);
        await expect(slow.visit).resolves.toBeUndefined();
        await expect(slow.favorites).resolves.toEqual([]);
        expect(late.asked()).toBe(1);
        expect(logError).toHaveBeenCalledTimes(1);

        const { auth } = setup({ own: async () => home({ visit: booking(1) }) });
        auth.getUser.mockRejectedValue(new Error('no network'));
        await expect(loadVisit()).resolves.toBeUndefined();
        expect(logWarn).toHaveBeenLastCalledWith('Home', 'Who opened the page is unknown', expect.any(Error));
    });
});

describe('a guest', () => {
    test('sees the nearest visit booked in this browser: neither a cancelled one nor one that is over', async () => {
        const { rpc } = setup({
            who: null,
            cookie: remembered(3, 2, 1, 4),
            receipts: { [id(1)]: receipt(1, { status: 'cancelled' }), [id(2)]: receipt(2), [id(3)]: receipt(3), [id(4)]: receipt(4, { start_at: '2026-12-08T07:00:00Z', end_at: '2026-12-08T08:00:00Z' }) },
        });
        await expect(loadVisit()).resolves.toMatchObject({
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

// W-007: the browser says it at once, and the page keeps a place for the visit or does not.
describe('whether a visit is expected', () => {
    const expected = () => loadHomeViewer().expected;
    /** The page is drawn from what the browser remembers of this account; `until` is when the visit it knows of is over. */
    const drawnFromMemory = (until: string | null) => {
        (cookies as jest.Mock).mockResolvedValue({ get: (name: string) => (until && name === 'kezek_visit_ahead' ? { value: `${CLIENT}~${Date.parse(until) / 1000}` } : undefined) });
        (getViewerAtHand as jest.Mock).mockResolvedValue({ memory: { userId: CLIENT } });
    };

    test('by what the browser remembers of its person', async () => {
        setup();
        drawnFromMemory('2026-12-08T10:00:00Z');
        await expect(expected()).resolves.toBe(true);
        drawnFromMemory('2026-12-08T09:00:00Z');
        await expect(expected()).resolves.toBe(false);
        drawnFromMemory(null);
        await expect(expected()).resolves.toBe(false);
        // Somebody else was signed in here before.
        (getViewerAtHand as jest.Mock).mockResolvedValue({ memory: { userId: STRANGER } });
        await expect(expected()).resolves.toBe(false);
    });

    test('by the booking made here without an account, until it is over', async () => {
        setup({ who: null, cookie: remembered(1) });
        await expect(expected()).resolves.toBe(true);
        setup({ who: null, cookie: `${id(1)}~${Date.parse('2026-12-08T08:59:59Z') / 1000}` });
        await expect(expected()).resolves.toBeNull();
    });

    test('nobody can tell when the page has waited for the truth: then it waits for the visit too', async () => {
        setup();
        await expect(expected()).resolves.toBeNull();
        setup({ who: null });
        await expect(expected()).resolves.toBeNull();
    });
});

describe('favorites', () => {
    const saved = async () => home({ favorites: ['b1'] });

    test('the saved branches of a signed-in client while the feature is on', async () => {
        (favoritesEnabled as jest.Mock).mockReturnValue(true);
        setup({ own: saved });
        await expect(loadHomeViewer().favorites).resolves.toEqual(['b1']);
        (favoritesEnabled as jest.Mock).mockReturnValue(false);
        await expect(loadHomeViewer().favorites).resolves.toEqual([]);
        (favoritesEnabled as jest.Mock).mockReturnValue(true);
        setup({ who: null, own: saved });
        await expect(loadHomeViewer().favorites).resolves.toEqual([]);
    });

    test('never those of the account that only the token names', async () => {
        (favoritesEnabled as jest.Mock).mockReturnValue(true);
        const strangers = home({ user_id: STRANGER, favorites: ['of-a-stranger'] });
        const answers = [strangers, home({ favorites: ['b1'] })];
        setup({ claimed: STRANGER, own: async () => answers.shift() });
        await expect(loadHomeViewer().favorites).resolves.toEqual(['b1']);
        setup({ who: null, claimed: STRANGER, own: async () => strangers });
        await expect(loadHomeViewer().favorites).resolves.toEqual([]);
    });
});
