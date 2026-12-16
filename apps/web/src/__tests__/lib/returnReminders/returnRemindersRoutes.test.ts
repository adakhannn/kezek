/**
 * Return reminders, HTTP (return reminders CONTRACT §3B, §7): the seven route handlers through their route modules —
 * the RETURN_REMINDERS_ENABLED gate before auth, auth (manager, client session, link), validation, the RPC
 * arguments, the error table in ru/ky/en, camelCase shapes, the /rr page with the «Записаться снова» rule, limiters
 * and Cache-Control: private, no-store.
 */
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAnonClient: jest.fn(() => ({ anon: true })) }));
jest.mock('@/lib/requestAuthContext', () => ({ createRequestSupabaseClient: jest.fn() }));
jest.mock('@/lib/rebookCandidates', () => ({ readRebookCatalog: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({
    RateLimitConfigs: { normal: { maxRequests: 30, windowMs: 60000, perSession: true }, public: { maxRequests: 10, windowMs: 60000 } },
    withRateLimit: jest.fn(async (_req: Request, _config: unknown, handler: () => Promise<Response>) => handler()),
}));
jest.mock('next/headers', () => ({ headers: jest.fn() }));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn() }));

import { NextResponse } from 'next/server';

import { serverReturnRemindersEn } from '@/app/_components/i18n/dictionaries/serverReturnReminders.en';
import { serverReturnRemindersKy } from '@/app/_components/i18n/dictionaries/serverReturnReminders.ky';
import { serverReturnRemindersRu } from '@/app/_components/i18n/dictionaries/serverReturnReminders.ru';
import * as dashboardRoute from '@/app/api/dashboard/return-reminders/route';
import * as serviceRoute from '@/app/api/dashboard/services/[id]/return-reminder/route';
import * as meRoute from '@/app/api/me/return-reminders/route';
import * as optOutRoute from '@/app/api/return-reminders/opt-out/route';
import * as viewRoute from '@/app/api/return-reminders/view/route';
import { BizAccessError } from '@/lib/authDiagnostics';
import { getBizContextForManagers } from '@/lib/authBiz';
import { logError } from '@/lib/log';
import { withRateLimit } from '@/lib/rateLimit';
import { readRebookCatalog } from '@/lib/rebookCandidates';
import { createRequestSupabaseClient } from '@/lib/requestAuthContext';
import { hashReturnReminderToken } from '@/lib/returnReminders/returnReminderToken';
import { readReturnReminderView } from '@/lib/returnReminders/returnRemindersHttp';
import { serviceReturnReminderField } from '@/lib/returnReminders/returnRemindersMappers';
import { getServiceClient } from '@/lib/supabaseService';

const { headers } = jest.requireMock('next/headers');
const { getLocaleFromCookieServer } = jest.requireMock('@/lib/cookies');

const BIZ = '11111111-1111-4111-8111-111111111111';
const CLIENT = '22222222-2222-4222-8222-222222222222';
const SERVICE = '33333333-3333-4333-8333-333333333333';
const BRANCH = '55555555-5555-4555-8555-555555555555';
const STAFF = '66666666-6666-4666-8666-666666666666';
const BOOKING = '77777777-7777-4777-8777-777777777777';
const TOKEN = 'A'.repeat(43);

type Rpc = jest.Mock<Promise<{ data: unknown; error: { message: string; code?: string } | null }>, [string, Record<string, unknown>]>;
let rpc: Rpc;
let user: { id: string } | null;
let businessRow: { data: unknown; error: { code?: string } | null };

const page = (extra: Record<string, unknown> = {}) => ({
    state: 'open', booking_id: BOOKING, biz_id: BIZ, business_name: 'Barber X', business_slug: 'barber-x', business_tz: 'Asia/Bishkek',
    branch_id: BRANCH, branch_name: 'Центр', staff_id: STAFF, staff_name: 'Азамат', start_at: '2027-02-08T09:00:00+00:00',
    service_ids: [SERVICE], driving_service: { name_ru: 'Стрижка', name_ky: 'Чач кырктыруу', name_en: 'Haircut' }, elapsed_days: 28,
    opted_out: 'none', ...extra,
});

function okResult(name: string): unknown {
    switch (name) {
        case 'return_reminder_stats': return { sent: 5, booked: 2, days: 30 };
        case 'update_return_reminder_settings': return { enabled: true, default_days: 45, enabled_at: '2027-01-01T00:00:00+00:00' };
        case 'set_service_group_return_reminder': return { mode: 'days', days: 21, updated: 2 };
        case 'return_reminders_account': return { enabled: true };
        case 'set_return_reminders_account': return { enabled: false };
        case 'return_reminder_by_token': return page();
        case 'opt_out_return_reminders_by_token': return { state: 'opted_out' };
        default: return null;
    }
}

const params = (values: Record<string, string>) => ({ params: Promise.resolve(values) });
const get = (url: string) => new Request(`http://localhost${url}`);
const json = (method: string, url: string, body: unknown) => new Request(`http://localhost${url}`, {
    method, body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json' },
});

type Actor = 'manager' | 'client' | 'link';
type Route = { name: string; call: () => Promise<Response>; actor: Actor; limit: 'none' | 'normal' | 'public' };
const ROUTES: Route[] = [
    { name: 'GET /api/dashboard/return-reminders', call: () => dashboardRoute.GET(get('/api/dashboard/return-reminders')), actor: 'manager', limit: 'none' },
    { name: 'PUT /api/dashboard/return-reminders', call: () => dashboardRoute.PUT(json('PUT', '/api/dashboard/return-reminders', { defaultDays: 45 })), actor: 'manager', limit: 'normal' },
    {
        name: 'PUT /api/dashboard/services/[id]/return-reminder',
        call: () => serviceRoute.PUT(json('PUT', `/api/dashboard/services/${SERVICE}/return-reminder`, { mode: 'days', days: 21 }), params({ id: SERVICE })),
        actor: 'manager', limit: 'normal',
    },
    { name: 'GET /api/me/return-reminders', call: () => meRoute.GET(get('/api/me/return-reminders')), actor: 'client', limit: 'none' },
    { name: 'PUT /api/me/return-reminders', call: () => meRoute.PUT(json('PUT', '/api/me/return-reminders', { enabled: false })), actor: 'client', limit: 'normal' },
    { name: 'POST /api/return-reminders/view', call: () => viewRoute.POST(json('POST', '/api/return-reminders/view', { token: TOKEN })), actor: 'link', limit: 'public' },
    {
        name: 'POST /api/return-reminders/opt-out',
        call: () => optOutRoute.POST(json('POST', '/api/return-reminders/opt-out', { token: TOKEN, scope: 'business' })), actor: 'link', limit: 'public',
    },
];

const catalog = (bookable = true) => ({
    ok: true as const,
    catalog: {
        bookableBusinessIds: new Set(bookable ? [BIZ] : []), activeServices: new Map([[SERVICE, BRANCH]]), activeBranchIds: new Set([BRANCH]),
        bookableStaff: new Map([[STAFF, BRANCH]]), staffServices: new Set([`${SERVICE}:${STAFF}`]),
    },
});

beforeEach(() => {
    jest.clearAllMocks();
    process.env.RETURN_REMINDERS_ENABLED = 'true';
    rpc = jest.fn(async (name: string) => ({ data: okResult(name), error: null }));
    user = { id: CLIENT };
    businessRow = { data: { return_reminders_enabled: true, return_reminders_default_days: 30 }, error: null };
    const from = jest.fn(() => ({ select: () => ({ eq: () => ({ maybeSingle: async () => businessRow }) }) }));
    jest.mocked(getServiceClient).mockReturnValue({ rpc, from } as never);
    jest.mocked(createRequestSupabaseClient).mockImplementation(async () => ({
        auth: { getUser: jest.fn(async () => ({ data: { user }, error: user ? null : { message: 'no session' } })) },
    }) as never);
    jest.mocked(getBizContextForManagers).mockResolvedValue({ userId: 'manager-user', bizId: BIZ } as never);
    jest.mocked(readRebookCatalog).mockResolvedValue(catalog());
    headers.mockResolvedValue(new Headers());
    getLocaleFromCookieServer.mockResolvedValue(null);
});

afterEach(() => {
    delete process.env.RETURN_REMINDERS_ENABLED;
});

describe('gates', () => {
    test('seven route handlers', () => expect(ROUTES).toHaveLength(7));

    test.each(ROUTES)('$name: 503 service_unavailable before auth while RETURN_REMINDERS_ENABLED is off', async (route) => {
        delete process.env.RETURN_REMINDERS_ENABLED;
        const response = await route.call();
        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({ ok: false, error: 'service_unavailable', message: serverReturnRemindersRu['server.returnReminders.unavailable'] });
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(response.headers.get('Retry-After')).toBe('5');
        expect(createRequestSupabaseClient).not.toHaveBeenCalled();
        expect(getBizContextForManagers).not.toHaveBeenCalled();
        expect(rpc).not.toHaveBeenCalled();
    });

    test.each(ROUTES)('$name: 200, no-store, the right actor and limiter', async (route) => {
        const response = await route.call();
        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect((await response.json()).ok).toBe(true);
        const args = rpc.mock.calls[0]?.[1] ?? {};
        if (route.actor === 'manager') {
            expect(args.p_biz).toBe(BIZ);
            expect(createRequestSupabaseClient).not.toHaveBeenCalled();
        } else if (route.actor === 'client') {
            expect(args.p_client).toBe(CLIENT);
            expect(getBizContextForManagers).not.toHaveBeenCalled();
        } else {
            expect(args.p_token_hash).toBe(hashReturnReminderToken(TOKEN));
            expect(createRequestSupabaseClient).not.toHaveBeenCalled();
            expect(getBizContextForManagers).not.toHaveBeenCalled();
        }
        if (route.limit === 'none') expect(withRateLimit).not.toHaveBeenCalled();
        else expect(withRateLimit).toHaveBeenCalledWith(expect.any(Request), route.limit === 'public'
            ? { maxRequests: 10, windowMs: 60000 } : { maxRequests: 30, windowMs: 60000, perSession: true }, expect.any(Function), expect.any(String));
    });

    test.each(ROUTES.filter((route) => route.actor === 'client'))('$name: no session → 401 unauthorized, no RPC', async (route) => {
        user = null;
        const response = await route.call();
        expect(response.status).toBe(401);
        expect(await response.json()).toEqual({ ok: false, error: 'unauthorized', message: serverReturnRemindersRu['server.returnReminders.unauthorized'] });
        expect(rpc).not.toHaveBeenCalled();
    });

    test.each(ROUTES.filter((route) => route.actor === 'manager'))('$name: not a manager → 403, no RPC', async (route) => {
        jest.mocked(getBizContextForManagers).mockRejectedValue(new BizAccessError('NO_BIZ_ACCESS'));
        const response = await route.call();
        expect(response.status).toBe(403);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('a rate-limit refusal also carries Cache-Control: private, no-store', async () => {
        jest.mocked(withRateLimit).mockResolvedValueOnce(NextResponse.json({ ok: false, error: 'rate_limit_exceeded' }, { status: 429 }));
        const response = await optOutRoute.POST(json('POST', '/api/return-reminders/opt-out', { token: TOKEN, scope: 'all' }));
        expect(response.status).toBe(429);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    });
});

describe('owner', () => {
    test('GET: settings from the business row and the 30-day numbers', async () => {
        const body = await (await dashboardRoute.GET(get('/api/dashboard/return-reminders'))).json();
        expect(rpc).toHaveBeenCalledWith('return_reminder_stats', { p_biz: BIZ, p_days: 30 });
        expect(body.data).toEqual({ settings: { enabled: true, defaultDays: 30 }, stats: { days: 30, sent: 5, booked: 2 } });
    });

    test('GET: the columns are missing (migration not applied) → 503 service_unavailable', async () => {
        businessRow = { data: null, error: { code: '42703' } };
        const response = await dashboardRoute.GET(get('/api/dashboard/return-reminders'));
        expect(response.status).toBe(503);
        expect((await response.json()).error).toBe('service_unavailable');
    });

    test.each([
        [{ enabled: false }, { p_enabled: false, p_default_days: null, p_set_default: false }],
        [{ defaultDays: 45 }, { p_enabled: null, p_default_days: 45, p_set_default: true }],
        [{ defaultDays: null }, { p_enabled: null, p_default_days: null, p_set_default: true }],
        [{ enabled: true, defaultDays: 7 }, { p_enabled: true, p_default_days: 7, p_set_default: true }],
    ])('PUT %j → the RPC arguments, { settings }', async (body, args) => {
        const response = await dashboardRoute.PUT(json('PUT', '/api/dashboard/return-reminders', body));
        expect(rpc).toHaveBeenCalledWith('update_return_reminder_settings', { p_biz: BIZ, ...args });
        expect((await response.json()).data).toEqual({ settings: { enabled: true, defaultDays: 45 } });
    });

    test.each([
        [{ defaultDays: 6 }, 'server.returnReminders.days'],
        [{ defaultDays: 366 }, 'server.returnReminders.days'],
        [{ defaultDays: 30.5 }, 'server.returnReminders.days'],
        [{ defaultDays: '30' }, 'server.returnReminders.days'],
        [{ enabled: 'yes' }, 'server.returnReminders.invalid'],
        ['[1]', 'server.returnReminders.invalid'],
        ['not json', 'server.returnReminders.invalid'],
    ] as const)('PUT %j → 400 validation before the business context', async (body, key) => {
        const response = await dashboardRoute.PUT(json('PUT', '/api/dashboard/return-reminders', body));
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ ok: false, error: 'validation', message: serverReturnRemindersRu[key] });
        expect(getBizContextForManagers).not.toHaveBeenCalled();
    });

    test.each([
        [{ mode: 'business' }, { p_mode: 'business', p_days: null }],
        [{ mode: 'off', days: null }, { p_mode: 'off', p_days: null }],
        [{ mode: 'days', days: 21 }, { p_mode: 'days', p_days: 21 }],
    ])('service PUT %j → the whole group', async (body, args) => {
        const upper = SERVICE.toUpperCase();
        const response = await serviceRoute.PUT(json('PUT', `/api/dashboard/services/${upper}/return-reminder`, body), params({ id: upper }));
        expect(rpc).toHaveBeenCalledWith('set_service_group_return_reminder', { p_biz: BIZ, p_service: SERVICE, ...args });
        expect((await response.json()).data).toEqual({ returnReminder: { mode: 'days', days: 21 }, updated: 2 });
    });

    test.each([
        [{ mode: 'weekly' }, 'server.returnReminders.invalid'],
        [{ mode: 'days' }, 'server.returnReminders.days'],
        [{ mode: 'days', days: 400 }, 'server.returnReminders.days'],
        [{ mode: 'off', days: 30 }, 'server.returnReminders.invalid'],
        [{}, 'server.returnReminders.invalid'],
    ] as const)('service PUT %j → 400', async (body, key) => {
        const response = await serviceRoute.PUT(json('PUT', `/api/dashboard/services/${SERVICE}/return-reminder`, body), params({ id: SERVICE }));
        expect(response.status).toBe(400);
        expect((await response.json()).message).toBe(serverReturnRemindersRu[key]);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('service PUT with an id that is not a UUID → 400 before auth', async () => {
        const response = await serviceRoute.PUT(json('PUT', '/api/dashboard/services/x/return-reminder', { mode: 'off' }), params({ id: 'x' }));
        expect(response.status).toBe(400);
        expect(getBizContextForManagers).not.toHaveBeenCalled();
    });

    test('a service of another business (42501) → 404 not_found', async () => {
        rpc.mockResolvedValue({ data: null, error: { message: 'SERVICE_FORBIDDEN', code: '42501' } });
        const response = await serviceRoute.PUT(json('PUT', `/api/dashboard/services/${SERVICE}/return-reminder`, { mode: 'off' }), params({ id: SERVICE }));
        expect(response.status).toBe(404);
        expect(await response.json()).toEqual({ ok: false, error: 'not_found', message: serverReturnRemindersRu['server.returnReminders.serviceNotFound'] });
    });

    test('the service payload field: only with the flag on and a readable row', () => {
        expect(serviceReturnReminderField({ return_reminder_mode: 'days', return_after_days: 21 })).toEqual({ return_reminder: { mode: 'days', days: 21 } });
        expect(serviceReturnReminderField({ return_reminder_mode: 'business', return_after_days: null })).toEqual({ return_reminder: { mode: 'business', days: null } });
        expect(serviceReturnReminderField({ return_reminder_mode: 'odd' })).toEqual({});
        expect(serviceReturnReminderField(null)).toEqual({});
        delete process.env.RETURN_REMINDERS_ENABLED;
        expect(serviceReturnReminderField({ return_reminder_mode: 'days', return_after_days: 21 })).toEqual({});
    });
});

describe('client profile', () => {
    test('GET and PUT', async () => {
        expect((await (await meRoute.GET(get('/api/me/return-reminders'))).json()).data).toEqual({ enabled: true });
        const response = await meRoute.PUT(json('PUT', '/api/me/return-reminders', { enabled: false }));
        expect(rpc).toHaveBeenLastCalledWith('set_return_reminders_account', { p_client: CLIENT, p_enabled: false });
        expect((await response.json()).data).toEqual({ enabled: false });
    });

    test.each([{}, { enabled: 'no' }, { enabled: null }])('PUT %j → 400', async (body) => {
        const response = await meRoute.PUT(json('PUT', '/api/me/return-reminders', body));
        expect(response.status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
    });
});

describe('links', () => {
    const view = async (body: unknown) => viewRoute.POST(json('POST', '/api/return-reminders/view', body));

    test('open: the page with the same master and services (slots)', async () => {
        const body = await (await view({ token: TOKEN })).json();
        expect(rpc).toHaveBeenCalledWith('return_reminder_by_token', { p_token_hash: hashReturnReminderToken(TOKEN) });
        expect(body.data).toEqual({
            state: 'open', businessName: 'Barber X', businessSlug: 'barber-x', branchName: 'Центр', staffName: 'Азамат',
            service: { nameRu: 'Стрижка', nameKy: 'Чач кырктыруу', nameEn: 'Haircut' },
            lastVisitAt: '2027-02-08T09:00:00+00:00', timeZone: 'Asia/Bishkek', elapsedDays: 28, optedOut: 'none',
            rebook: {
                action: 'slots', preset: { branchId: BRANCH, staffId: STAFF, serviceIds: [SERVICE] },
                webPath: `/b/barber-x/booking?step=4&branch=${BRANCH}&staff=${STAFF}&service=${SERVICE}&rebook=1`,
            },
        });
        expect(JSON.stringify(body)).not.toContain(BOOKING);
    });

    test('the master left → choose_staff; the salon takes no online bookings → no button', async () => {
        const left = catalog();
        left.catalog.bookableStaff = new Map();
        jest.mocked(readRebookCatalog).mockResolvedValueOnce(left);
        expect((await (await view({ token: TOKEN })).json()).data.rebook.action).toBe('choose_staff');
        jest.mocked(readRebookCatalog).mockResolvedValueOnce(catalog(false));
        expect((await (await view({ token: TOKEN })).json()).data.rebook).toBeNull();
    });

    test('the catalog cannot be read → the salon page, logged', async () => {
        jest.mocked(readRebookCatalog).mockResolvedValueOnce({ ok: false, error: new Error('down') });
        const body = await (await view({ token: TOKEN })).json();
        expect(body.data.rebook).toEqual({ action: 'business_page', preset: { branchId: null, staffId: null, serviceIds: [] }, webPath: '/b/barber-x' });
        expect(logError).toHaveBeenCalled();
    });

    test('invalid: an unknown link from the database; a malformed token is 400 without a database call', async () => {
        rpc.mockResolvedValueOnce({ data: { state: 'invalid' }, error: null });
        expect((await (await view({ token: TOKEN })).json()).data).toEqual({ state: 'invalid' });
        rpc.mockClear();
        expect((await view({ token: 'short' })).status).toBe(400);
        expect((await view({})).status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
        expect(await readReturnReminderView('short', { db: { rpc } as never, anon: {} as never })).toEqual({ ok: true, data: { state: 'invalid' } });
    });

    test('readReturnReminderView is usable by the site page directly', async () => {
        const result = await readReturnReminderView(TOKEN, { db: { rpc } as never, anon: {} as never });
        expect(result).toMatchObject({ ok: true, data: { state: 'open', businessSlug: 'barber-x' } });
    });

    test.each(['business', 'all'] as const)('opt-out %s', async (scope) => {
        const response = await optOutRoute.POST(json('POST', '/api/return-reminders/opt-out', { token: TOKEN, scope }));
        expect(rpc).toHaveBeenCalledWith('opt_out_return_reminders_by_token', { p_token_hash: hashReturnReminderToken(TOKEN), p_scope: scope });
        expect((await response.json()).data).toEqual({ state: 'opted_out' });
    });

    test('opt-out: a bad scope or a malformed token is 400 without a database call', async () => {
        expect((await optOutRoute.POST(json('POST', '/api/return-reminders/opt-out', { token: TOKEN, scope: 'everything' }))).status).toBe(400);
        expect((await optOutRoute.POST(json('POST', '/api/return-reminders/opt-out', { token: 'x', scope: 'all' }))).status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
    });
});

describe('the error table (CONTRACT §3B)', () => {
    const DICTIONARIES = { ru: serverReturnRemindersRu, ky: serverReturnRemindersKy, en: serverReturnRemindersEn } as const;
    const put = () => dashboardRoute.PUT(json('PUT', '/api/dashboard/return-reminders', { enabled: true }));

    describe.each(['ru', 'ky', 'en'] as const)('in %s', (locale) => {
        beforeEach(() => headers.mockResolvedValue(new Headers(locale === 'ru' ? {} : { 'x-kezek-locale': locale })));

        test.each([
            ['RETURN_REMINDER_BUSINESS_NOT_FOUND', 'P0002', 404, 'not_found', 'server.returnReminders.serviceNotFound'],
            ['INVALID_RETURN_REMINDER_SETTINGS', '22023', 400, 'validation', 'server.returnReminders.invalid'],
            ['canceling statement due to lock timeout', '55P03', 503, 'return_reminder_busy', 'server.returnReminders.busy'],
            ['could not serialize', '40001', 503, 'return_reminder_busy', 'server.returnReminders.busy'],
            ['OUTBOX_LEASE_LOST', 'PT409', 503, 'return_reminder_busy', 'server.returnReminders.busy'],
            ['function does not exist', 'PGRST202', 503, 'service_unavailable', 'server.returnReminders.unavailable'],
            ['internal failure: secret', 'XX000', 500, 'internal', 'server.returnReminders.failed'],
        ] as const)('raised %s (%s) → %i %s', async (message, code, status, error, key) => {
            rpc.mockResolvedValue({ data: null, error: { message, code } });
            const response = await put();
            expect(response.status).toBe(status);
            expect(await response.json()).toEqual({ ok: false, error, message: DICTIONARIES[locale][key] });
            expect(response.headers.get('Retry-After')).toBe(status === 503 ? '5' : null);
            expect(JSON.stringify(jest.mocked(logError).mock.calls)).not.toContain('secret');
        });

        test('days out of range', async () => {
            const response = await dashboardRoute.PUT(json('PUT', '/api/dashboard/return-reminders', { defaultDays: 1 }));
            expect((await response.json()).message).toBe(DICTIONARIES[locale]['server.returnReminders.days']);
        });
    });
});

describe('PUT settings names the business on screen (X-Kezek-Biz-Id)', () => {
    const save = (biz?: string) => dashboardRoute.PUT(new Request('http://localhost/api/dashboard/return-reminders', {
        method: 'PUT', headers: { 'content-type': 'application/json', ...(biz ? { 'x-kezek-biz-id': biz } : {}) }, body: JSON.stringify({ enabled: false }),
    }));

    test('another business is current: 409, nothing is written', async () => {
        const response = await save(BRANCH);
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ error: 'business_mismatch', message: 'Открыт другой бизнес. Обновите экран и повторите.' });
        expect(rpc).not.toHaveBeenCalled();
    });

    test('the same business, or no header: saved', async () => {
        expect((await save(BIZ)).status).toBe(200);
        expect((await save()).status).toBe(200);
        expect(rpc).toHaveBeenCalledTimes(2);
    });
});
