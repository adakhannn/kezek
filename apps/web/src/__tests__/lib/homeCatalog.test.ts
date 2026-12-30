/** What the home page reads for everybody (lib/homeCatalog): the list, the kinds of service, the free time and the facts. */
import { loadHomeBoard, loadHomeFacts, loadHomeKinds, loadMobileHome, readHomeCatalog, readHomeKinds } from '@/lib/homeCatalog';
import { logWarn } from '@/lib/log';
import { loadPublicAvailability } from '@/lib/publicAvailability';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

jest.mock('next/cache', () => jest.requireActual('@/__tests__/helpers/nextCache').cacheLikeNext());
jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/publicAvailability', () => ({ loadPublicAvailability: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAnonClient: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));

const { state: next } = jest.requireMock('next/cache');

type Row = Record<string, unknown>;
type Reply = { data: unknown; error: unknown };
const QUERY = { audience: null, q: '', cat: null, specialty: null, page: 1 } as const;
const DAY = '2026-12-08';

const business = (id: string, categories: string[] | null, extra: Row = {}): Row => ({
    id, slug: `${id}-slug`, name: id.toUpperCase(), address: null, phones: null, categories, review_avg: null, review_count: null, logo_url: null,
    cover_url: null, audience: 'all', ...extra,
});
const CATEGORIES = [{ slug: 'barbershop', name_ru: 'Барбершоп' }, { slug: 'massazh', name_ru: ' Массаж ' }, { slug: 'pusto', name_ru: null }];

/** A table that answers the whole chain of a query; the calls of the chain are kept. */
function table(reply: Reply) {
    const calls: unknown[][] = [];
    const chain: Record<string, unknown> = { then: (done: (value: Reply) => unknown, failed: (error: unknown) => unknown) => Promise.resolve(reply).then(done, failed) };
    for (const method of ['select', 'in', 'eq', 'order', 'limit', 'maybeSingle']) {
        chain[method] = (...args: unknown[]) => { calls.push([method, ...args]); return chain; };
    }
    return { chain, calls };
}

function setup({ rows = [] as Row[], total, catalog, branches = { data: [], error: null }, businesses = { data: [], error: null }, billing = { data: { launched_at: null }, error: null }, masters = {} as Record<string, unknown[] | Error> }: {
    rows?: Row[]; total?: number; catalog?: (args: Row) => Reply | Promise<Reply>; branches?: Reply; businesses?: Reply; billing?: Reply; masters?: Record<string, unknown[] | Error>;
} = {}) {
    // Another world: nothing is kept of the previous one.
    next.clear();
    const rpc = jest.fn(async (_name: string, args: Row): Promise<Reply> => catalog?.(args) ?? {
        data: { total: total ?? rows.length, rows: rows.slice(Number(args.p_offset), Number(args.p_offset) + Number(args.p_limit)) }, error: null,
    });
    const tables = { branches: table(branches), businesses: table(businesses), categories: table({ data: CATEGORIES, error: null }), billing_settings: table(billing) };
    const from = (name: keyof typeof tables) => tables[name].chain;
    (createSupabaseAnonClient as jest.Mock).mockReturnValue({ rpc, from });
    const queueRpc = jest.fn(async (_name: string, { p_biz }: Row) => {
        const open = masters[String(p_biz)] ?? [];
        return open instanceof Error ? { data: null, error: open } : { data: open, error: null };
    });
    (getServiceClient as jest.Mock).mockReturnValue({ rpc: queueRpc, from });
    return { rpc, queueRpc, tables };
}

beforeEach(() => jest.clearAllMocks());

describe('the list', () => {
    test('a place with its kind, its rating, its branches and the mark of a queue clients join themselves', async () => {
        const { rpc } = setup({
            rows: [business('a', ['massazh', 'barbershop'], { review_avg: '4.80', review_count: 3 }), business('b', ['pusto']), business('c', null)],
            total: 45,
            branches: { data: [{ id: 'a1', biz_id: 'a', name: 'Юг', address: 'Ош' }, { id: 'a2', biz_id: 'a', name: 'Центр', address: null }], error: null },
            businesses: { data: [{ id: 'a', walk_in_queue_mode: 'clients' }, { id: 'b', walk_in_queue_mode: 'staff' }], error: null },
        });
        const { salons, total } = await readHomeCatalog({ audience: 'men', q: 'гель', cat: 'massazh', specialty: 'nails', page: 2 });
        expect(rpc).toHaveBeenCalledWith('public_catalog_businesses', {
            p_order: 'rating', p_limit: 20, p_offset: 20, p_audience: 'men', p_q: 'гель', p_cat: 'massazh', p_specialty: 'nails',
        });
        expect({ salons, total }).toEqual({ salons: [], total: 45 });

        const first = await readHomeCatalog(QUERY);
        expect(first.salons.map(({ kind, liveQueue, branches }) => ({ kind, liveQueue, branches: branches.length }))).toEqual([
            { kind: { slug: 'massazh', name: 'Массаж' }, liveQueue: true, branches: 2 },
            { kind: null, liveQueue: false, branches: 0 },
            { kind: null, liveQueue: false, branches: 0 },
        ]);
        expect(first.salons[0]).toMatchObject({ review_avg: 4.8, review_count: 3 });
        expect(first.salons[1]).toMatchObject({ review_avg: null, review_count: 0 });
    });

    test('settings of queues that cannot be read hide the marks, not the places; branches that cannot be read are a failure', async () => {
        setup({ rows: [business('a', null)], businesses: { data: null, error: { message: 'down' } } });
        expect((await readHomeCatalog(QUERY)).salons).toHaveLength(1);
        setup({ rows: [business('a', null)], branches: { data: null, error: new Error('down') } });
        await expect(readHomeCatalog(QUERY)).rejects.toThrow('down');
    });

    test('pages up to the asked one come as one list, without a place that has moved between them', async () => {
        const { rpc } = setup({
            catalog: ({ p_offset }) => ({ data: { total: 41, rows: p_offset === 0 ? [business('a', null), business('b', null)] : [business('b', null), business('c', null)] }, error: null }),
        });
        const list = await loadHomeBoard({ ...QUERY, page: 2 }, DAY).list;
        expect(list.ok && [list.total, ...list.salons.map(({ id }) => id)]).toEqual([41, 'a', 'b', 'c']);
        expect(rpc.mock.calls.map(([, args]) => args.p_offset)).toEqual([0, 20]);
    });

    test('a failure is an answer: the rest of the page stays', async () => {
        setup({ catalog: () => ({ data: null, error: { message: 'down' } }) });
        const { first, list, times } = loadHomeBoard(QUERY, DAY);
        await expect(list).resolves.toEqual({ ok: false });
        await expect(first).resolves.toBeNull();
        await expect(times).resolves.toEqual({ availability: null, queues: [] });
        expect(logWarn).toHaveBeenCalledTimes(1);
    });
});

describe('the kinds of service', () => {
    test('those with the most places first, all pages of the catalogue counted, kinds without a name left out', async () => {
        const rows = [...Array.from({ length: 50 }, (_, index) => business(`b${index}`, ['barbershop'])), business('m1', ['massazh', 'massazh']), business('m2', ['pusto'])];
        const { rpc } = setup({ rows });
        await expect(readHomeKinds('women')).resolves.toEqual([{ slug: 'barbershop', name: 'Барбершоп' }, { slug: 'massazh', name: 'Массаж' }]);
        expect(rpc.mock.calls.map(([, args]) => [args.p_offset, args.p_audience])).toEqual([[0, 'women'], [50, 'women']]);
    });

    test('the chosen kind can always be seen and taken off, even when nobody has it or nothing was read', async () => {
        setup({ rows: [business('m', ['massazh'])] });
        await expect(loadHomeKinds(null, 'massazh')).resolves.toHaveLength(1);
        await expect(loadHomeKinds(null, 'barbershop')).resolves.toEqual([{ slug: 'barbershop', name: 'Барбершоп' }, { slug: 'massazh', name: 'Массаж' }]);
        await expect(loadHomeKinds(null, 'net-takogo')).resolves.toContainEqual({ slug: 'net-takogo', name: 'net-takogo' });
        setup({ catalog: () => ({ data: null, error: { message: 'down' } }) });
        await expect(loadHomeKinds(null, 'massazh')).resolves.toEqual([{ slug: 'massazh', name: 'massazh' }]);
        await expect(loadHomeKinds(null, null)).resolves.toEqual([]);
    });
});

describe('the free time', () => {
    const places = (count: number) => Array.from({ length: count }, (_, index) => business(`p${String(index).padStart(2, '0')}`, null));
    const queues = (...ids: string[]): Reply => ({ data: ids.map((id) => ({ id, walk_in_queue_mode: 'clients' })), error: null });
    const nothingFree = { ok: true, data: { day: DAY, generatedAt: 'now', businesses: [] } };

    test('twenty places a question; a page that failed leaves its places without a time', async () => {
        setup({ rows: places(25) });
        (loadPublicAvailability as jest.Mock).mockImplementation(async ({ query }: { query: { bizIds: string[] } }) => (query.bizIds.length === 20
            ? { ok: true, data: { day: DAY, generatedAt: 'now', businesses: query.bizIds.map((bizId) => ({ bizId })) } }
            : { ok: false, status: 503, message: 'down' }));
        const { availability } = await loadHomeBoard({ ...QUERY, page: 2 }, DAY).times;
        expect(availability?.businesses).toHaveLength(20);
        expect((loadPublicAvailability as jest.Mock).mock.calls.map(([{ query }]) => [query.day, query.bizIds.length])).toEqual([[DAY, 20], [DAY, 5]]);
    });

    test('is that of the chosen side and specialty: an answer for one side is not given to the other', async () => {
        setup({ rows: places(1) });
        (loadPublicAvailability as jest.Mock).mockResolvedValue(nothingFree);
        for (const audience of ['men', 'women'] as const) await loadHomeBoard({ ...QUERY, audience, specialty: 'hair' }, DAY).times;
        expect((loadPublicAvailability as jest.Mock).mock.calls.map(([{ query }]) => query)).toEqual(['men', 'women'].map((audience) =>
            expect.objectContaining({ audience, specialty: 'hair', day: DAY, bizIds: ['p00'] })));
    });

    test('a queue is open while somebody takes people from it; nobody else is asked about', async () => {
        const { queueRpc } = setup({ rows: places(3), businesses: queues('p00', 'p01'), masters: { p00: [{ staff_id: 's' }], p01: [] } });
        (loadPublicAvailability as jest.Mock).mockResolvedValue(nothingFree);
        await expect(loadHomeBoard(QUERY, DAY).times).resolves.toMatchObject({ queues: ['p00'] });
        expect(queueRpc.mock.calls).toEqual([['walk_in_masters_today', { p_biz: 'p00' }], ['walk_in_masters_today', { p_biz: 'p01' }]]);
    });

    test('what could not be read is not claimed', async () => {
        setup({ rows: places(1), businesses: queues('p00'), masters: { p00: new Error('down') } });
        (loadPublicAvailability as jest.Mock).mockRejectedValue(new Error('down'));
        await expect(loadHomeBoard(QUERY, DAY).times).resolves.toEqual({ availability: null, queues: [] });
        setup();
        await expect(loadHomeBoard(QUERY, DAY).times).resolves.toEqual({ availability: null, queues: [] });
    });
});

// B-105, W-005: after some minutes of quiet every answer of the database takes long, and the list with its times needs several of them.
describe('the first visitor after a quiet while', () => {
    const HOUR_MS = 60 * 60_000;
    const told = (bizIds: readonly string[], startAt: string) =>
        ({ day: DAY, businesses: bizIds.map((bizId) => ({ bizId, nearest: { branchId: `${bizId}1`, day: DAY, startAt } })) });

    /** A database that answers after `takes`; the places and the free time change between two visits. */
    function world() {
        const now = { places: ['a', 'b'], startAt: 'morning', takes: 0, fails: false };
        const answer = async <T>(value: T): Promise<T> => {
            if (now.takes) await new Promise((resolve) => { setTimeout(resolve, now.takes); });
            if (now.fails) throw new Error('the database is away');
            return value;
        };
        const { rpc, queueRpc } = setup({
            catalog: () => answer({ data: { total: now.places.length, rows: now.places.map((id) => business(id, ['massazh'])) }, error: null }),
            businesses: { data: [{ id: 'a', walk_in_queue_mode: 'clients' }], error: null },
            masters: { a: [{ staff_id: 's' }] },
        });
        (loadPublicAvailability as jest.Mock).mockImplementation(({ query }: { query: { bizIds: string[] } }) =>
            answer({ ok: true, data: { generatedAt: 'then', ...told(query.bizIds, now.startAt) } }));
        return { now, rpc, queueRpc };
    }
    const askedTimes = () => (loadPublicAvailability as jest.Mock).mock.calls.map(([{ query }]) => query.bizIds.join());
    /** What a promise has given by now. */
    const seen = <T>(promise: Promise<T>) => {
        const box: { value?: T } = {};
        void promise.then((value) => { box.value = value; });
        return box;
    };
    const visit = async () => {
        const board = loadHomeBoard(QUERY, DAY);
        await Promise.all([board.first, board.list, board.times]);
    };
    const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

    // The clock goes on from test to test: a reading that failed is remembered for half a minute.
    let clock = Date.parse(`${DAY}T03:00:00Z`);
    beforeEach(() => {
        clock += 7 * 24 * HOUR_MS;
        jest.useFakeTimers({ now: clock });
    });
    afterEach(() => { jest.useRealTimers(); });

    test('sees the places of last time at once; the present ones come with their times, which are read beside the list and once', async () => {
        const { now, queueRpc } = world();
        await visit();
        jest.setSystemTime(Date.now() + 3 * HOUR_MS);
        Object.assign(now, { startAt: 'noon', takes: 1000 });

        const board = loadHomeBoard(QUERY, DAY);
        const [first, list, times] = [seen(board.first), seen(board.list), seen(board.times)];
        await pass(0);
        expect(first.value).toMatchObject({ salons: [{ id: 'a' }, { id: 'b' }], total: 2, times: told(['a', 'b'], 'morning'), fresh: false });
        expect(list.value).toBeUndefined();
        expect(queueRpc).toHaveBeenCalledTimes(2);

        await pass(1000);
        expect(list.value).toMatchObject({ ok: true, total: 2 });
        expect(times.value).toMatchObject({ availability: told(['a', 'b'], 'noon'), queues: ['a'] });
        expect(askedTimes()).toEqual(['a,b', 'a,b']);
        expect(queueRpc).toHaveBeenCalledTimes(2);
    });

    test('other places by now: they come in the place of the old ones, with times of their own', async () => {
        const { now } = world();
        await visit();
        jest.setSystemTime(Date.now() + 3 * HOUR_MS);
        Object.assign(now, { places: ['b', 'c'], takes: 1000 });
        const board = loadHomeBoard(QUERY, DAY);
        const [list, times] = [seen(board.list), seen(board.times)];
        await expect(board.first).resolves.toMatchObject({ salons: [{ id: 'a' }, { id: 'b' }] });
        await pass(1000);
        expect(list.value).toMatchObject({ salons: [{ id: 'b' }, { id: 'c' }] });
        expect(times.value).toBeUndefined();
        await pass(1000);
        expect(times.value?.availability).toMatchObject(told(['b', 'c'], 'morning'));
        expect(askedTimes()).toEqual(['a,b', 'a,b', 'b,c']);
    });

    test('a time told four minutes ago is shown too, one told six minutes ago is not', async () => {
        const { now } = world();
        await visit();
        now.takes = 1000;
        jest.setSystemTime(Date.now() + 4 * 60_000);
        await expect(loadHomeBoard(QUERY, DAY).first).resolves.toMatchObject({ fresh: true });
        // A request of its own, two minutes later, before anybody has got a new answer.
        jest.setSystemTime(Date.now() + 2 * 60_000);
        await expect(loadHomeBoard(QUERY, DAY).first).resolves.toMatchObject({ fresh: false });
    });

    test('places of the day before yesterday are not shown: the page waits for the present ones', async () => {
        const { now } = world();
        await visit();
        jest.setSystemTime(Date.now() + 25 * HOUR_MS);
        Object.assign(now, { places: ['b'], takes: 1000 });
        const first = seen(loadHomeBoard(QUERY, DAY).first);
        await pass(999);
        expect(first.value).toBeUndefined();
        await pass(2);
        expect(first.value).toMatchObject({ salons: [{ id: 'b' }], times: null, fresh: false });
    });

    test('nobody last time is not «никого нет» now', async () => {
        const { now } = world();
        now.places = [];
        await visit();
        jest.setSystemTime(Date.now() + HOUR_MS);
        Object.assign(now, { places: ['c'], takes: 1000 });
        const first = seen(loadHomeBoard(QUERY, DAY).first);
        await pass(999);
        expect(first.value).toBeUndefined();
        await pass(2);
        expect(first.value).toMatchObject({ salons: [{ id: 'c' }] });
    });

    test('the database is away: the places of last time stay, a time or a queue of an hour ago is not told', async () => {
        const { now, queueRpc } = world();
        await visit();
        jest.setSystemTime(Date.now() + HOUR_MS);
        now.fails = true;
        queueRpc.mockRejectedValue(new Error('the database is away'));
        const board = loadHomeBoard(QUERY, DAY);
        await expect(board.first).resolves.toMatchObject({ fresh: false });
        await expect(board.list).resolves.toMatchObject({ ok: true, salons: [{ id: 'a' }, { id: 'b' }] });
        await expect(board.times).resolves.toEqual({ availability: null, queues: [] });
    });

    test('the database has been away for four minutes: the time of then is still told, the queue of then is not promised', async () => {
        const { now, queueRpc } = world();
        await visit();
        jest.setSystemTime(Date.now() + 4 * 60_000);
        now.fails = true;
        queueRpc.mockRejectedValue(new Error('the database is away'));
        await expect(loadHomeBoard(QUERY, DAY).times).resolves.toMatchObject({ availability: told(['a', 'b'], 'morning'), queues: [] });
    });

    test('times that are known wait for the mark of an open queue a second and no longer', async () => {
        const { queueRpc } = world();
        await visit();
        jest.setSystemTime(Date.now() + HOUR_MS);
        queueRpc.mockReturnValue(new Promise(() => undefined));
        const times = seen(loadHomeBoard(QUERY, DAY).times);
        await pass(999);
        expect(times.value).toBeUndefined();
        await pass(2);
        expect(times.value).toMatchObject({ availability: told(['a', 'b'], 'morning'), queues: [] });
    });

    test('the kinds of last time do for a day, the next visitor gets the new ones', async () => {
        const { now, rpc } = world();
        await loadHomeKinds(null, null);
        jest.setSystemTime(Date.now() + HOUR_MS);
        now.takes = 1000;
        const kinds = seen(loadHomeKinds(null, null));
        await pass(0);
        expect(kinds.value).toEqual([{ slug: 'massazh', name: 'Массаж' }]);
        expect(rpc).toHaveBeenCalledTimes(2);
        jest.setSystemTime(Date.now() + 25 * HOUR_MS);
        const later = seen(loadHomeKinds(null, null));
        await pass(0);
        expect(later.value).toBeUndefined();
    });

    test('the answer for the app has only present places; their queues are read beside the list', async () => {
        const { now, queueRpc } = world();
        const page = { audience: null, q: '', cat: null, page: 1 };
        await loadMobileHome(page);
        jest.setSystemTime(Date.now() + HOUR_MS);
        Object.assign(now, { places: ['a', 'c'], takes: 1000 });
        const home = seen(loadMobileHome(page));
        await pass(0);
        expect(queueRpc).toHaveBeenCalledTimes(2);
        expect(home.value).toBeUndefined();
        await pass(1000);
        expect(home.value).toMatchObject({ salons: [{ id: 'a' }, { id: 'c' }], queues: ['a'] });
        expect(queueRpc).toHaveBeenCalledTimes(2);
    });
});

describe('the answer for the app', () => {
    const PAGE = { audience: 'men', q: 'гель', cat: 'massazh', page: 2 } as const;

    test('one page of the list with the queues that are open, the kinds and the facts', async () => {
        const { rpc, queueRpc } = setup({
            catalog: ({ p_offset }) => ({ data: { total: 21, rows: p_offset === 20 ? [business('a', ['massazh'])] : [business('b', ['barbershop'])] }, error: null }),
            businesses: { data: [{ id: 'a', walk_in_queue_mode: 'clients' }], error: null },
            masters: { a: [{ staff_id: 's' }] },
        });
        await expect(loadMobileHome(PAGE)).resolves.toMatchObject({
            total: 21,
            salons: [{ id: 'a', liveQueue: true, kind: { slug: 'massazh', name: 'Массаж' } }],
            queues: ['a'],
            kinds: [{ slug: 'massazh' }, { slug: 'barbershop' }],
            facts: { queueExists: true, free: true },
        });
        // The list is one page and not all the pages up to it.
        expect(rpc.mock.calls.filter(([, args]) => args.p_order === 'rating').map(([, args]) => args)).toEqual([{
            p_order: 'rating', p_limit: 20, p_offset: 20, p_audience: 'men', p_q: 'гель', p_cat: 'massazh',
        }]);
        expect(queueRpc).toHaveBeenCalledTimes(1);
    });

    test('a list that cannot be read is a failure; the marks, the kinds and the facts are not', async () => {
        setup({ catalog: () => ({ data: null, error: { message: 'down' } }) });
        await expect(loadMobileHome(PAGE)).rejects.toBeTruthy();
        setup({ rows: [business('a', null)], businesses: { data: [{ id: 'a', walk_in_queue_mode: 'clients' }], error: null }, masters: { a: new Error('down') }, billing: { data: null, error: new Error('down') } });
        await expect(loadMobileHome({ ...PAGE, page: 1 })).resolves.toMatchObject({ total: 1, queues: [], facts: { queueExists: false, free: false } });
    });
});

describe('the facts', () => {
    test.each([
        ['before the tariffs', { data: { launched_at: null }, error: null }, true],
        ['after them', { data: { launched_at: '2027-03-01T00:00:00Z' }, error: null }, false],
        ['a database without the row', { data: null, error: null }, false],
    ])('«бесплатно» %s', async (_when, billing, isFree) => {
        const { tables } = setup({ billing, businesses: { data: [{ id: 'a' }], error: null } });
        await expect(loadHomeFacts()).resolves.toEqual({ queueExists: true, free: isFree });
        // Only an approved business that lets clients join by themselves.
        expect(tables.businesses.calls).toEqual(expect.arrayContaining([['eq', 'is_approved', true], ['eq', 'in_catalog', true], ['eq', 'walk_in_queue_mode', 'clients']]));
    });

    test('nothing is promised when they cannot be read', async () => {
        setup({ billing: { data: null, error: new Error('down') } });
        await expect(loadHomeFacts()).resolves.toEqual({ queueExists: false, free: false });
    });
});
