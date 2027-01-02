/**
 * Client direction C, package S (docs/design/CLIENT_REDESIGN_PLAN.md): GET /api/public/availability,
 * /api/public/availability/days and /api/public/specialties. The SQL function's equality with the time
 * step is proven in supabase/tests_critical_scenarios.sql (scenario 10); here: validation, the envelope,
 * cache headers, partial answers, the anonymous rule and the 503 while the function is not deployed.
 */
import { GET as availabilityGET } from '@/app/api/public/availability/route';
import { GET as daysGET } from '@/app/api/public/availability/days/route';
import { GET as specialtiesGET } from '@/app/api/public/specialties/route';
import { AVAILABILITY_MESSAGES } from '@/lib/publicAvailability';
import { translateServerMessage } from '@/lib/serverMessages';
import { createSupabaseAnonClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAnonClient: jest.fn(), createSupabaseServerClient: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn(), logInfo: jest.fn() }));

type Result = { data: unknown; error: unknown };
type RpcCall = { name: string; args: Record<string, unknown> };

const BIZ_A = '11111111-1111-4111-8111-111111111111';
const BIZ_B = '22222222-2222-4222-8222-222222222222';
const BRANCH_A1 = 'a1a1a1a1-0000-4000-8000-000000000001';
const BRANCH_A2 = 'a2a2a2a2-0000-4000-8000-000000000002';
const BRANCH_B1 = 'b1b1b1b1-0000-4000-8000-000000000003';
const SERVICE = 'c0c0c0c0-0000-4000-8000-000000000004';
const STAFF = 'd0d0d0d0-0000-4000-8000-000000000005';

// 2026-12-09 10:00 in Asia/Bishkek (UTC+6).
const NOW = new Date('2026-12-09T04:00:00Z');
const TODAY = '2026-12-09';
const TOMORROW = '2026-12-10';

/** A Supabase client stand-in: tables answer `tables[name]`, RPCs answer `rpc(name, args)`. */
function fakeClient(tables: Record<string, Result>, rpc: (call: RpcCall) => Result | Promise<Result>) {
    const rpcCalls: RpcCall[] = [];
    const tableCalls: Array<{ table: string; method: string; args: unknown[] }> = [];
    const from = jest.fn((table: string) => {
        const chain: Record<string, unknown> = {};
        for (const method of ['select', 'eq', 'in', 'order', 'limit', 'range', 'not', 'is']) {
            chain[method] = (...args: unknown[]) => {
                tableCalls.push({ table, method, args });
                return chain;
            };
        }
        const answer = () => Promise.resolve(tables[table] ?? { data: [], error: null });
        chain.then = (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) => answer().then(resolve, reject);
        return chain;
    });
    const rpcFn = jest.fn((name: string, args: Record<string, unknown> = {}) => {
        // The closures of the branches are read beside the slots and never count as a slot request.
        if (name === 'branch_closures_ahead') return Promise.resolve(tables.branch_closures_ahead ?? { data: [], error: null });
        const call = { name, args };
        rpcCalls.push(call);
        const promise = Promise.resolve().then(() => rpc(call));
        return Object.assign(promise, { abortSignal: () => promise });
    });
    return { client: { from, rpc: rpcFn }, rpcCalls, tableCalls };
}

const baseTables = (): Record<string, Result> => ({
    businesses: { data: [{ id: BIZ_A, tz: 'Asia/Bishkek' }, { id: BIZ_B, tz: null }], error: null },
    branches: {
        data: [
            { id: BRANCH_A1, biz_id: BIZ_A, name: 'Центр' },
            { id: BRANCH_A2, biz_id: BIZ_A, name: 'Юг' },
            { id: BRANCH_B1, biz_id: BIZ_B, name: 'Главный' },
        ],
        error: null,
    },
    branch_working_hours: {
        data: [
            { branch_id: BRANCH_A1, intervals: [{ start: '09:00', end: '20:00' }] },
            { branch_id: BRANCH_B1, intervals: [] },
        ],
        error: null,
    },
    branch_promotions: {
        data: [
            { biz_id: BIZ_A, branch_id: BRANCH_A1, promotion_type: 'free_after_n_visits', params: { visit_count: 5 }, valid_from: '2026-12-01', valid_to: null },
            // R1/R12: a hidden type and a row with invalid params never mark a branch.
            { biz_id: BIZ_A, branch_id: BRANCH_A2, promotion_type: 'birthday_discount', params: { discount_percent: 10 }, valid_from: null, valid_to: null },
            { biz_id: BIZ_A, branch_id: BRANCH_A2, promotion_type: 'first_visit_discount', params: { discount_percent: 0 }, valid_from: null, valid_to: null },
            { biz_id: BIZ_B, branch_id: BRANCH_B1, promotion_type: 'first_visit_discount', params: { discount_percent: 10 }, valid_from: null, valid_to: '2026-12-01' },
        ],
        error: null,
    },
});

/** Business-local «HH:MM» on a day as the instant PostgREST returns. */
const at = (day: string, time: string) => {
    const [h, m] = time.split(':').map(Number);
    const [y, mo, d] = day.split('-').map(Number);
    return new Date(Date.UTC(y, mo - 1, d, h - 6, m)).toISOString().replace('.000Z', '+00:00');
};

function startsRpc(byBranch: Record<string, Result>) {
    return ({ args }: RpcCall) => byBranch[String(args.p_branch_id)] ?? { data: [], error: null };
}

const request = (path: string, headers: Record<string, string> = {}) => new Request(`http://localhost${path}`, { headers });

beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask'] });
});

afterEach(() => {
    jest.useRealTimers();
});

describe('GET /api/public/availability', () => {
    test('the break of a branch is left out of its hours; the strip still covers the whole day', async () => {
        const tables = baseTables();
        (tables.branch_working_hours.data as { breaks?: unknown }[])[0].breaks = [{ start: '13:00', end: '14:00' }];
        (getServiceClient as jest.Mock).mockReturnValue(fakeClient(tables, () => ({ data: [], error: null })).client);
        const body = await (await availabilityGET(request(`/api/public/availability?day=${TODAY}&biz=${BIZ_A}`))).json();
        expect(body.data.businesses[0].branches.find((branch: { branchId: string }) => branch.branchId === BRANCH_A1)).toMatchObject({
            hours: [{ start: '09:00', end: '13:00' }, { start: '14:00', end: '20:00' }], window: { start: '09:00', end: '20:00' },
        });
    });

    test('home rows: mask, free count, nearest per branch and business, promotion flag, cache header', async () => {
        const fake = fakeClient(baseTables(), startsRpc({
            [BRANCH_A1]: {
                data: [
                    { day: TODAY, start_at: at(TODAY, '14:00') },
                    { day: TODAY, start_at: at(TODAY, '14:15') },
                    { day: TODAY, start_at: at(TODAY, '17:30') },
                    { day: TODAY, start_at: null },
                ],
                error: null,
            },
            [BRANCH_A2]: { data: [{ day: TODAY, start_at: at(TODAY, '11:00') }, { day: TODAY, start_at: null }], error: null },
            [BRANCH_B1]: { data: [{ day: TOMORROW, start_at: at(TOMORROW, '09:00') }, { day: TODAY, start_at: null }], error: null },
        }));
        (getServiceClient as jest.Mock).mockReturnValue(fake.client);

        const response = await availabilityGET(request(`/api/public/availability?day=${TODAY}&biz=${BIZ_B},${BIZ_A}`));
        const body = await response.json();

        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe('public, s-maxage=60, stale-while-revalidate=120');
        expect(body.ok).toBe(true);
        expect(body.data.day).toBe(TODAY);
        // The order of `biz` is kept.
        expect(body.data.businesses.map((b: { bizId: string }) => b.bizId)).toEqual([BIZ_B, BIZ_A]);

        const [b, a] = body.data.businesses;
        expect(a.hasPromotion).toBe(true);
        expect(b.hasPromotion).toBe(false); // ended before today
        // R12: the badge is per branch.
        expect(a.branches.map((branch: { branchId: string; hasPromotion: boolean }) => [branch.branchId, branch.hasPromotion])).toEqual([[BRANCH_A1, true], [BRANCH_A2, false]]);
        expect(a.tz).toBe('Asia/Bishkek');
        expect(b.tz).toBe('Asia/Bishkek'); // NULL tz → default

        const a1 = a.branches.find((branch: { branchId: string }) => branch.branchId === BRANCH_A1);
        expect(a1).toMatchObject({ status: 'ok', hours: [{ start: '09:00', end: '20:00' }], window: { start: '09:00', end: '20:00' }, cellMin: 30, freeCount: 3 });
        // 22 cells 09:00–20:00: 14:00 and 14:15 → cell 10, 17:30 → cell 17.
        expect(a1.mask).toBe('0000000000100000010000');
        expect(a1.nearest).toEqual({ day: TODAY, startAt: '2026-12-09T08:00:00Z' });
        // The business nearest is the earliest branch nearest.
        expect(a.nearest).toEqual({ branchId: BRANCH_A2, day: TODAY, startAt: '2026-12-09T05:00:00Z' });

        // Closed today ([] hours), nothing free today, nearest tomorrow.
        expect(b.branches[0]).toMatchObject({ status: 'ok', hours: [], window: { start: '09:00', end: '21:00' }, freeCount: 0, mask: '0'.repeat(24) });
        expect(b.nearest).toEqual({ branchId: BRANCH_B1, day: TOMORROW, startAt: '2026-12-10T03:00:00Z' });

        // One call per branch, the nearest lookahead from `day`, computed with the service client.
        expect(fake.rpcCalls).toHaveLength(3);
        expect(fake.rpcCalls[0]).toEqual({
            name: 'get_public_branch_times_v1',
            args: { p_branch_id: BRANCH_A1, p_from: TODAY, p_days: 14, p_stop_at_first: true },
        });
    });

    test('a closed branch says until when and why, and never shows its usual hours', async () => {
        const tables = baseTables();
        tables.branch_closures_ahead = { data: [{ branch_id: BRANCH_A1, date_from: TODAY, date_to: TOMORROW, note: 'Ремонт' }], error: null };
        const fake = fakeClient(tables, () => ({ data: [], error: null }));
        (getServiceClient as jest.Mock).mockReturnValue(fake.client);
        const body = await (await availabilityGET(request(`/api/public/availability?day=${TODAY}&biz=${BIZ_A}`))).json();
        const branch = (id: string) => body.data.businesses[0].branches.find((item: { branchId: string }) => item.branchId === id);
        expect(branch(BRANCH_A1)).toMatchObject({ hours: [], freeCount: 0, closure: { until: TOMORROW, note: 'Ремонт' } });
        expect(branch(BRANCH_A2)).not.toHaveProperty('closure');
    });

    test('a database without closures, or a failed read of them, changes nothing', async () => {
        for (const code of ['PGRST202', '57014']) {
            const tables = baseTables();
            tables.branch_closures_ahead = { data: null, error: { code, message: 'x' } };
            const fake = fakeClient(tables, () => ({ data: [], error: null }));
            (getServiceClient as jest.Mock).mockReturnValue(fake.client);
            const response = await availabilityGET(request(`/api/public/availability?day=${TODAY}&biz=${BIZ_A}`));
            const body = await response.json();
            expect(response.status).toBe(200);
            expect(body.data.businesses[0].branches[0]).toMatchObject({ hours: [{ start: '09:00', end: '20:00' }] });
            expect(JSON.stringify(body)).not.toContain('closure');
        }
    });

    test('passes specialty, audience, services and master to the SQL function', async () => {
        const tables = baseTables();
        tables.businesses = { data: [{ id: BIZ_A, tz: 'Asia/Bishkek' }], error: null };
        const fake = fakeClient(tables, () => ({ data: [], error: null }));
        (getServiceClient as jest.Mock).mockReturnValue(fake.client);

        const response = await availabilityGET(request(
            `/api/public/availability?day=${TOMORROW}&slug=salon-a&branch=${BRANCH_A1}&service=${SERVICE}&staff=${STAFF}&specialty=hair&audience=women`,
        ));
        expect(response.status).toBe(200);
        expect(fake.rpcCalls).toEqual([{
            name: 'get_public_branch_times_v1',
            args: {
                p_branch_id: BRANCH_A1, p_from: TOMORROW, p_days: 13, p_service_ids: [SERVICE], p_specialty: 'hair',
                p_audience: 'women', p_staff_id: STAFF, p_stop_at_first: true,
            },
        }]);
        const body = await response.json();
        expect(body.data.businesses[0].branches).toHaveLength(1);
        expect(body.data.businesses[0].nearest).toBeNull();
    });

    test('a failed or slow branch answers unavailable; the rest still returns', async () => {
        const fake = fakeClient(baseTables(), startsRpc({
            [BRANCH_A1]: { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } },
            [BRANCH_B1]: { data: [{ day: TODAY, start_at: at(TODAY, '12:00') }], error: null },
        }));
        (getServiceClient as jest.Mock).mockReturnValue(fake.client);

        const response = await availabilityGET(request(`/api/public/availability?day=${TODAY}&biz=${BIZ_A},${BIZ_B}`));
        const body = await response.json();
        expect(response.status).toBe(200);
        const a1 = body.data.businesses[0].branches.find((branch: { branchId: string }) => branch.branchId === BRANCH_A1);
        expect(a1).toEqual({ branchId: BRANCH_A1, status: 'unavailable', hours: [{ start: '09:00', end: '20:00' }], window: { start: '09:00', end: '20:00' }, hasPromotion: true });
        expect(body.data.businesses[1].branches[0]).toMatchObject({ status: 'ok', freeCount: 1 });
    });

    test('503 «unavailable» while the SQL function is not deployed', async () => {
        const fake = fakeClient(baseTables(), () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }));
        (getServiceClient as jest.Mock).mockReturnValue(fake.client);

        const response = await availabilityGET(request(`/api/public/availability?day=${TODAY}&biz=${BIZ_A}`));
        const body = await response.json();
        expect(response.status).toBe(503);
        expect(body).toMatchObject({ ok: false, error: 'service_unavailable' });
        expect(response.headers.get('Cache-Control') ?? '').not.toContain('s-maxage');
    });

    test('ignores the Authorization header: the same anonymous computation for a signed-in manager', async () => {
        const fake = fakeClient(baseTables(), () => ({ data: [], error: null }));
        (getServiceClient as jest.Mock).mockReturnValue(fake.client);

        const anonymous = await (await availabilityGET(request(`/api/public/availability?day=${TODAY}&biz=${BIZ_A}`))).json();
        const manager = await (await availabilityGET(request(`/api/public/availability?day=${TODAY}&biz=${BIZ_A}`, { Authorization: 'Bearer manager-token' }))).json();

        expect(manager.data.businesses).toEqual(anonymous.data.businesses);
        expect(createSupabaseServerClient).not.toHaveBeenCalled();
        expect(fake.rpcCalls.every((call) => !('p_viewer' in call.args))).toBe(true);
    });

    // B-105: after a quiet while every answer of the database takes long, so the number of steps is what a client waits for.
    test('two steps to the database: what does not need an earlier answer is asked together', async () => {
        const known: string[] = [];
        const askedWith: Record<string, string[]> = {};
        const slowly = (name: string, reply: Result) => {
            askedWith[name] = [...known].sort();
            return new Promise<Result>((resolve) => { setTimeout(() => { known.push(name); resolve(reply); }, 5); });
        };
        const tables = baseTables();
        const chain = (table: string) => {
            const query: Record<string, unknown> = {};
            for (const method of ['select', 'eq', 'in', 'order', 'limit']) query[method] = () => query;
            query.then = (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) => slowly(table, tables[table]).then(resolve, reject);
            return query;
        };
        const rpc = (name: string) => {
            const reply = slowly(name, { data: [], error: null });
            return Object.assign(reply, { abortSignal: () => reply });
        };
        (getServiceClient as jest.Mock).mockReturnValue({ from: chain, rpc });
        expect((await availabilityGET(request(`/api/public/availability?day=${TODAY}&biz=${BIZ_A}`))).status).toBe(200);
        const both = ['branches', 'businesses'];
        expect(askedWith).toEqual({
            businesses: [], branches: [], branch_working_hours: both, branch_promotions: both, branch_closures_ahead: both, get_public_branch_times_v1: both,
        });
    });

    test('a business that is not approved stays out with its branches, though they are asked beside it', async () => {
        const tables = baseTables();
        tables.businesses = { data: [{ id: BIZ_A, tz: 'Asia/Bishkek' }], error: null };
        const fake = fakeClient(tables, () => ({ data: [], error: null }));
        (getServiceClient as jest.Mock).mockReturnValue(fake.client);
        const body = await (await availabilityGET(request(`/api/public/availability?day=${TODAY}&biz=${BIZ_A},${BIZ_B}`))).json();
        expect(body.data.businesses.map((item: { bizId: string }) => item.bizId)).toEqual([BIZ_A]);
        expect(fake.rpcCalls.map((call) => call.args.p_branch_id)).toEqual([BRANCH_A1, BRANCH_A2]);
    });

    test('unknown slug → 404; unknown branch of the salon → 404', async () => {
        const tables = baseTables();
        tables.businesses = { data: [], error: null };
        (getServiceClient as jest.Mock).mockReturnValue(fakeClient(tables, () => ({ data: [], error: null })).client);
        expect((await availabilityGET(request(`/api/public/availability?day=${TODAY}&slug=nope`))).status).toBe(404);

        const other = baseTables();
        other.businesses = { data: [{ id: BIZ_A, tz: 'Asia/Bishkek' }], error: null };
        (getServiceClient as jest.Mock).mockReturnValue(fakeClient(other, () => ({ data: [], error: null })).client);
        const unknownBranch = 'e0e0e0e0-0000-4000-8000-000000000009';
        expect((await availabilityGET(request(`/api/public/availability?day=${TODAY}&slug=salon-a&branch=${unknownBranch}`))).status).toBe(404);
    });

    test('services of another branch → 400 from the SQL check', async () => {
        const fake = fakeClient(baseTables(), () => ({ data: null, error: { code: '22023', message: 'INVALID_AVAILABILITY_INPUT' } }));
        (getServiceClient as jest.Mock).mockReturnValue(fake.client);
        const response = await availabilityGET(request(`/api/public/availability?day=${TODAY}&slug=salon-a&branch=${BRANCH_A1}&service=${SERVICE}`));
        expect(response.status).toBe(400);
        expect((await response.json()).error).toBe('validation');
    });

    test.each([
        ['no day', `/api/public/availability?biz=${BIZ_A}`],
        ['bad day', `/api/public/availability?day=2026-02-30&biz=${BIZ_A}`],
        ['yesterday', `/api/public/availability?day=2026-12-08&biz=${BIZ_A}`],
        ['day + 14', `/api/public/availability?day=2026-12-23&biz=${BIZ_A}`],
        ['no target', `/api/public/availability?day=${TODAY}`],
        ['both biz and slug', `/api/public/availability?day=${TODAY}&biz=${BIZ_A}&slug=a`],
        ['not a uuid', `/api/public/availability?day=${TODAY}&biz=nope`],
        ['21 businesses', `/api/public/availability?day=${TODAY}&biz=${Array.from({ length: 21 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`).join(',')}`],
        ['service without branch', `/api/public/availability?day=${TODAY}&slug=a&service=${SERVICE}`],
        ['service with biz', `/api/public/availability?day=${TODAY}&biz=${BIZ_A}&branch=${BRANCH_A1}&service=${SERVICE}`],
        ['staff with biz', `/api/public/availability?day=${TODAY}&biz=${BIZ_A}&staff=${STAFF}`],
        ['unknown specialty', `/api/public/availability?day=${TODAY}&biz=${BIZ_A}&specialty=dentist`],
        ['unknown audience', `/api/public/availability?day=${TODAY}&biz=${BIZ_A}&audience=kids`],
    ])('400 for %s', async (_label, path) => {
        (getServiceClient as jest.Mock).mockReturnValue(fakeClient(baseTables(), () => ({ data: [], error: null })).client);
        const response = await availabilityGET(request(path));
        expect(response.status).toBe(400);
        expect((await response.json()).ok).toBe(false);
    });

    test('day + 13 is the last allowed day', async () => {
        (getServiceClient as jest.Mock).mockReturnValue(fakeClient(baseTables(), () => ({ data: [], error: null })).client);
        expect((await availabilityGET(request(`/api/public/availability?day=2026-12-22&biz=${BIZ_A}`))).status).toBe(200);
    });

    test('every 400/404/503 message has ky and en translations', async () => {
        for (const message of Object.values(AVAILABILITY_MESSAGES)) {
            expect(translateServerMessage(message, 'en')).not.toBe(message);
            expect(translateServerMessage(message, 'ky')).not.toBe(message);
        }
        expect(translateServerMessage(AVAILABILITY_MESSAGES.dayInvalid, 'en')).toBe('Give the day as YYYY-MM-DD, from today up to 13 days ahead');
    });
});

describe('GET /api/public/availability/days', () => {
    const daysTables = (): Record<string, Result> => ({
        branches: { data: [{ id: BRANCH_A1, biz_id: BIZ_A }], error: null },
        businesses: { data: [{ id: BIZ_A, tz: 'Asia/Bishkek' }], error: null },
        // Wednesday (3) 09:00–20:00, Thursday (4) no row.
        branch_working_hours: { data: [{ day_of_week: 3, intervals: [{ start: '09:00', end: '20:00' }] }], error: null },
    });

    test('open / full / off days with counts = distinct times, first start and window', async () => {
        const fake = fakeClient(daysTables(), ({ args }) => ({
            data: [
                { day: TODAY, start_at: at(TODAY, '15:00') },
                { day: TODAY, start_at: at(TODAY, '12:00') },
                { day: TODAY, start_at: null },
                { day: TOMORROW, start_at: null },
            ].filter((row) => row.day >= String(args.p_from) && row.day < addDays(String(args.p_from), Number(args.p_days))),
            error: null,
        }));
        (getServiceClient as jest.Mock).mockReturnValue(fake.client);

        const response = await daysGET(request(`/api/public/availability/days?branch=${BRANCH_A1}&service=${SERVICE}&days=3`));
        const body = await response.json();
        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe('public, s-maxage=30, stale-while-revalidate=60');
        expect(body.data).toMatchObject({ branchId: BRANCH_A1, tz: 'Asia/Bishkek' });
        expect(body.data.days).toEqual([
            { day: TODAY, state: 'open', count: 2, firstStartAt: '2026-12-09T06:00:00Z', window: { start: '09:00', end: '20:00' } },
            { day: TOMORROW, state: 'full', count: 0, firstStartAt: null, window: { start: '09:00', end: '21:00' } },
            { day: '2026-12-11', state: 'off', count: 0, firstStartAt: null, window: null },
        ]);
        // Parallel chunks cover every day exactly once, without the lookahead stop.
        const covered = fake.rpcCalls.flatMap((call) => Array.from({ length: Number(call.args.p_days) }, (_, i) => addDays(String(call.args.p_from), i)));
        expect(covered.sort()).toEqual([TODAY, TOMORROW, '2026-12-11']);
        expect(fake.rpcCalls.every((call) => !call.args.p_stop_at_first && (call.args.p_service_ids as string[])[0] === SERVICE)).toBe(true);
    });

    test('a branch open round the clock: no day is lost to the 1000 rows PostgREST answers at most', async () => {
        const fake = fakeClient(daysTables(), ({ args }) => {
            const rows = Array.from({ length: Number(args.p_days) }, (_, index) => addDays(String(args.p_from), index)).flatMap((day) => [
                ...Array.from({ length: 96 }, (_, quarter) => ({ day, start_at: new Date(Date.parse(at(day, '00:00')) + quarter * 900_000).toISOString() })),
                { day, start_at: null },
            ]);
            return { data: rows.slice(0, 1000), error: null };
        });
        (getServiceClient as jest.Mock).mockReturnValue(fake.client);
        const body = await (await daysGET(request(`/api/public/availability/days?branch=${BRANCH_A1}&service=${SERVICE}&days=14`))).json();
        expect(body.data.days.map((day: { state: string; count: number }) => [day.state, day.count])).toEqual(Array.from({ length: 14 }, () => ['open', 96]));
        // One row per time, not per master: twelve masters with a day of ten hours already make more than 1000 rows in four days.
        expect(new Set(fake.rpcCalls.map((call) => call.name))).toEqual(new Set(['get_public_branch_times_v1']));
    });

    test('a day of a closed branch stays «off» and carries the closure; a day with free time never does', async () => {
        const tables = daysTables();
        tables.branch_closures_ahead = { data: [{ branch_id: BRANCH_A1, date_from: TODAY, date_to: TOMORROW, note: null }], error: null };
        const fake = fakeClient(tables, () => ({ data: [{ day: TODAY, start_at: at(TODAY, '15:00') }], error: null }));
        (getServiceClient as jest.Mock).mockReturnValue(fake.client);
        const body = await (await daysGET(request(`/api/public/availability/days?branch=${BRANCH_A1}&service=${SERVICE}&days=3`))).json();
        expect(body.data.days.map((day: { state: string; closure?: unknown }) => [day.state, day.closure])).toEqual([['open', undefined], ['off', { until: TOMORROW, note: null }], ['off', undefined]]);
    });

    test('a later window of the ribbon: from up to the last day of booking', async () => {
        const ask = async (from: string) => {
            (getServiceClient as jest.Mock).mockReturnValue(fakeClient(daysTables(), () => ({ data: [], error: null })).client);
            return daysGET(request(`/api/public/availability/days?branch=${BRANCH_A1}&service=${SERVICE}&from=${from}&days=5`));
        };
        const body = await (await ask(addDays(TODAY, 56))).json();
        expect(body.data.days.map((day: { day: string }) => day.day)).toEqual([56, 57, 58, 59, 60].map((n) => addDays(TODAY, n)));
        expect((await ask(addDays(TODAY, 61))).status).toBe(400);
    });

    test('defaults: from today, 14 days', async () => {
        const fake = fakeClient(daysTables(), () => ({ data: [], error: null }));
        (getServiceClient as jest.Mock).mockReturnValue(fake.client);
        const body = await (await daysGET(request(`/api/public/availability/days?branch=${BRANCH_A1}&service=${SERVICE}&staff=${STAFF}`))).json();
        expect(body.data.days).toHaveLength(14);
        expect(body.data.days[0].day).toBe(TODAY);
        expect(fake.rpcCalls.every((call) => call.args.p_staff_id === STAFF)).toBe(true);
    });

    test.each([
        ['no branch', `/api/public/availability/days?service=${SERVICE}`],
        ['no service', `/api/public/availability/days?branch=${BRANCH_A1}`],
        ['past from', `/api/public/availability/days?branch=${BRANCH_A1}&service=${SERVICE}&from=2026-12-08`],
        ['15 days', `/api/public/availability/days?branch=${BRANCH_A1}&service=${SERVICE}&days=15`],
        ['0 days', `/api/public/availability/days?branch=${BRANCH_A1}&service=${SERVICE}&days=0`],
        ['21 services', `/api/public/availability/days?branch=${BRANCH_A1}&${Array.from({ length: 21 }, (_, i) => `service=00000000-0000-4000-8000-${String(i).padStart(12, '0')}`).join('&')}`],
    ])('400 for %s', async (_label, path) => {
        (getServiceClient as jest.Mock).mockReturnValue(fakeClient(daysTables(), () => ({ data: [], error: null })).client);
        expect((await daysGET(request(path))).status).toBe(400);
    });

    test('unknown branch → 404; function missing → 503; failure → 503', async () => {
        const noBranch = daysTables();
        noBranch.branches = { data: [], error: null };
        (getServiceClient as jest.Mock).mockReturnValue(fakeClient(noBranch, () => ({ data: [], error: null })).client);
        expect((await daysGET(request(`/api/public/availability/days?branch=${BRANCH_A1}&service=${SERVICE}`))).status).toBe(404);

        (getServiceClient as jest.Mock).mockReturnValue(fakeClient(daysTables(), () => ({ data: null, error: { code: '42883', message: 'function does not exist' } })).client);
        expect((await daysGET(request(`/api/public/availability/days?branch=${BRANCH_A1}&service=${SERVICE}`))).status).toBe(503);

        (getServiceClient as jest.Mock).mockReturnValue(fakeClient(daysTables(), () => ({ data: null, error: { code: '57014', message: 'timeout' } })).client);
        const failed = await daysGET(request(`/api/public/availability/days?branch=${BRANCH_A1}&service=${SERVICE}`));
        expect(failed.status).toBe(503);
        expect((await failed.json()).error).toBe('service_unavailable');
    });
});

describe('GET /api/public/specialties', () => {
    test('specialties with bookable salons for the side, by sort, from one SQL call', async () => {
        // public_specialty_counts (audit A8) already filters, counts and sorts; the route maps the rows.
        const fake = fakeClient({}, ({ name, args }) => ({
            data: name === 'public_specialty_counts'
                ? (args.p_audience === 'women'
                    ? [{ slug: 'hair', salon_count: 2 }, { slug: 'nails', salon_count: 1 }]
                    : [{ slug: 'hair', salon_count: 2 }, { slug: 'barber', salon_count: 1 }, { slug: 'nails', salon_count: '1' }])
                : null,
            error: null,
        }));
        (createSupabaseAnonClient as jest.Mock).mockReturnValue(fake.client);

        const all = await specialtiesGET(request('/api/public/specialties'));
        expect(all.status).toBe(200);
        expect(all.headers.get('Cache-Control')).toBe('public, s-maxage=300, stale-while-revalidate=600');
        expect((await all.json()).data).toEqual([
            { slug: 'hair', salonCount: 2 },
            { slug: 'barber', salonCount: 1 },
            { slug: 'nails', salonCount: 1 },
        ]);
        expect(fake.rpcCalls.at(-1)).toEqual({ name: 'public_specialty_counts', args: {} });

        const women = await (await specialtiesGET(request('/api/public/specialties?audience=women'))).json();
        expect(women.data).toEqual([{ slug: 'hair', salonCount: 2 }, { slug: 'nails', salonCount: 1 }]);
        expect(fake.rpcCalls.at(-1)).toEqual({ name: 'public_specialty_counts', args: { p_audience: 'women' } });
        expect(fake.tableCalls).toHaveLength(0);
    });

    test('400 for a wrong audience; 500 when the catalogue fails', async () => {
        (createSupabaseAnonClient as jest.Mock).mockReturnValue(fakeClient({}, () => ({ data: [], error: null })).client);
        expect((await specialtiesGET(request('/api/public/specialties?audience=kids'))).status).toBe(400);

        (createSupabaseAnonClient as jest.Mock).mockReturnValue(fakeClient({}, () => ({ data: null, error: { code: 'XX000', message: 'boom' } })).client);
        const failed = await specialtiesGET(request('/api/public/specialties'));
        expect(failed.status).toBe(500);
        expect(JSON.stringify(await failed.json())).not.toContain('boom');
    });
});

function addDays(day: string, days: number) {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}
