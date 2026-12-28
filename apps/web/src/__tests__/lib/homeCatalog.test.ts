/** What the home page reads for everybody (lib/homeCatalog): the list, the kinds of service, the free time and the facts. */
import { loadHomeFacts, loadHomeKinds, loadHomeList, loadHomeTimes, loadMobileHome, readHomeCatalog, readHomeKinds } from '@/lib/homeCatalog';
import { logWarn } from '@/lib/log';
import { loadPublicAvailability } from '@/lib/publicAvailability';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

jest.mock('next/cache', () => ({ unstable_cache: (read: unknown) => read }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/publicAvailability', () => ({ loadPublicAvailability: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAnonClient: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));

type Row = Record<string, unknown>;
type Reply = { data: unknown; error: unknown };
const QUERY = { audience: null, q: '', cat: null, specialty: null, page: 1 } as const;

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
    rows?: Row[]; total?: number; catalog?: (args: Row) => Reply; branches?: Reply; businesses?: Reply; billing?: Reply; masters?: Record<string, unknown[] | Error>;
} = {}) {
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
        const list = await loadHomeList({ ...QUERY, page: 2 });
        expect(list.ok && [list.total, ...list.salons.map(({ id }) => id)]).toEqual([41, 'a', 'b', 'c']);
        expect(rpc.mock.calls.map(([, args]) => args.p_offset)).toEqual([0, 20]);
    });

    test('a failure is an answer: the rest of the page stays', async () => {
        setup({ catalog: () => ({ data: null, error: { message: 'down' } }) });
        await expect(loadHomeList(QUERY)).resolves.toEqual({ ok: false });
        expect(logWarn).toHaveBeenCalled();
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
    const day = '2026-12-08';
    const places = (count: number, liveQueue: (index: number) => boolean = () => false) => ({
        ok: true as const, total: count,
        salons: Array.from({ length: count }, (_, index) => ({
            id: `p${String(index).padStart(2, '0')}`, slug: 's', name: 'n', address: null, kind: null, review_avg: null, review_count: 0, liveQueue: liveQueue(index), branches: [],
        })),
    });
    const FILTERS = { day, specialty: null, audience: null } as const;

    test('twenty places a question; a page that failed leaves its places without a time', async () => {
        setup();
        (loadPublicAvailability as jest.Mock).mockImplementation(async ({ query }: { query: { bizIds: string[] } }) => (query.bizIds.length === 20
            ? { ok: true, data: { day, generatedAt: 'now', businesses: query.bizIds.map((bizId) => ({ bizId })) } }
            : { ok: false, status: 503, message: 'down' }));
        const { availability } = await loadHomeTimes(places(25), FILTERS);
        expect(availability?.businesses).toHaveLength(20);
        expect((loadPublicAvailability as jest.Mock).mock.calls.map(([{ query }]) => query.bizIds.length)).toEqual([20, 5]);
    });

    test('a queue is open while somebody takes people from it; nobody else is asked about', async () => {
        const { queueRpc } = setup({ masters: { p00: [{ staff_id: 's' }], p01: [] } });
        (loadPublicAvailability as jest.Mock).mockResolvedValue({ ok: true, data: { day, generatedAt: 'now', businesses: [] } });
        await expect(loadHomeTimes(places(3, (index) => index < 2), FILTERS)).resolves.toMatchObject({ queues: ['p00'] });
        expect(queueRpc.mock.calls).toEqual([['walk_in_masters_today', { p_biz: 'p00' }], ['walk_in_masters_today', { p_biz: 'p01' }]]);
    });

    test('what could not be read is not claimed', async () => {
        setup({ masters: { p00: new Error('down') } });
        (loadPublicAvailability as jest.Mock).mockRejectedValue(new Error('down'));
        await expect(loadHomeTimes(places(1, () => true), FILTERS)).resolves.toEqual({ availability: null, queues: [] });
        await expect(loadHomeTimes({ ok: false }, FILTERS)).resolves.toEqual({ availability: null, queues: [] });
        await expect(loadHomeTimes(places(0), FILTERS)).resolves.toEqual({ availability: null, queues: [] });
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
