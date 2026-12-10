/**
 * Favorites («Избранное»), HTTP (favorites CONTRACT §3A, §7): the five route handlers through their route modules —
 * the FAVORITES_ENABLED gate before auth, auth (client session vs manager), the RPC arguments, the error table in
 * ru/ky/en, camelCase shapes, the rate limit on writes and Cache-Control: private, no-store.
 */
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/requestAuthContext', () => ({ createRequestSupabaseClient: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({
    RateLimitConfigs: { normal: { maxRequests: 30, windowMs: 60000, perSession: true } },
    withRateLimit: jest.fn(async (_req: Request, _config: unknown, handler: () => Promise<Response>) => handler()),
}));
jest.mock('next/headers', () => ({ headers: jest.fn() }));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn() }));

import { NextResponse } from 'next/server';

import { serverFavoritesEn } from '@/app/_components/i18n/dictionaries/serverFavorites.en';
import { serverFavoritesKy } from '@/app/_components/i18n/dictionaries/serverFavorites.ky';
import { serverFavoritesRu } from '@/app/_components/i18n/dictionaries/serverFavorites.ru';
import * as dashboardRoute from '@/app/api/dashboard/favorites/route';
import * as branchRoute from '@/app/api/me/favorites/[branchId]/route';
import * as idsRoute from '@/app/api/me/favorites/ids/route';
import * as listRoute from '@/app/api/me/favorites/route';
import { BizAccessError } from '@/lib/authDiagnostics';
import { getBizContextForManagers } from '@/lib/authBiz';
import { readBusinessFavoritesTotal } from '@/lib/favorites/favoritesService';
import { logError } from '@/lib/log';
import { withRateLimit } from '@/lib/rateLimit';
import { createRequestSupabaseClient } from '@/lib/requestAuthContext';
import { getServiceClient } from '@/lib/supabaseService';

const { headers } = jest.requireMock('next/headers');
const { getLocaleFromCookieServer } = jest.requireMock('@/lib/cookies');

const BIZ = '11111111-1111-4111-8111-111111111111';
const CLIENT = '22222222-2222-4222-8222-222222222222';
const BRANCH = '55555555-5555-4555-8555-555555555555';
const BRANCH2 = '66666666-6666-4666-8666-666666666666';

type Rpc = jest.Mock<Promise<{ data: unknown; error: { message: string; code?: string } | null }>, [string, Record<string, unknown>]>;
let rpc: Rpc;
let user: { id: string } | null;

const itemRow = (extra: Record<string, unknown> = {}) => ({
    branch_id: BRANCH, biz_id: BIZ,
    business: { slug: 'barber-x', name: 'Barber X', logo_url: 'https://x/logo.png', cover_url: null, review_avg: 4.8, review_count: 12, secret: 'x' },
    branch: { name: 'Центр', address: 'Ленина 1', is_active: true },
    bookable: true, last_visit_at: '2026-11-20T04:00:00.123456+00:00', added_at: '2026-12-01T05:00:00+00:00', phone: '+996555000111',
    ...extra,
});
const item = {
    branchId: BRANCH, bizId: BIZ,
    business: { slug: 'barber-x', name: 'Barber X', logoUrl: 'https://x/logo.png', coverUrl: null, reviewAvg: 4.8, reviewCount: 12 },
    branch: { name: 'Центр', address: 'Ленина 1', isActive: true },
    bookable: true, lastVisitAt: '2026-11-20T04:00:00.123Z', addedAt: '2026-12-01T05:00:00.000Z',
};

function okResult(name: string): unknown {
    switch (name) {
        case 'favorite_list': return { items: [itemRow(), itemRow({ branch_id: BRANCH2, bookable: false, last_visit_at: null, branch: { name: 'Архив', address: null, is_active: false } })] };
        case 'favorite_branch_ids': return [BRANCH, BRANCH2];
        case 'favorite_add': return { ok: true, added: true, count: 3 };
        case 'favorite_remove': return { ok: true, removed: false, count: 2 };
        case 'business_favorite_stats': return { total: 4, branches: [{ branch_id: BRANCH, count: 3 }, { branch_id: BRANCH2, count: 1 }] };
        default: return null;
    }
}

const params = (values: Record<string, string>) => ({ params: Promise.resolve(values) });
const get = (url: string) => new Request(`http://localhost${url}`);
const send = (method: string, url: string) => new Request(`http://localhost${url}`, { method });

type Route = { name: string; call: () => Promise<Response>; manager: boolean; write: boolean };
const ROUTES: Route[] = [
    { name: 'GET /api/me/favorites', call: () => listRoute.GET(get('/api/me/favorites')), manager: false, write: false },
    { name: 'GET /api/me/favorites/ids', call: () => idsRoute.GET(get('/api/me/favorites/ids')), manager: false, write: false },
    { name: 'PUT /api/me/favorites/[branchId]', call: () => branchRoute.PUT(send('PUT', `/api/me/favorites/${BRANCH}`), params({ branchId: BRANCH })), manager: false, write: true },
    { name: 'DELETE /api/me/favorites/[branchId]', call: () => branchRoute.DELETE(send('DELETE', `/api/me/favorites/${BRANCH}`), params({ branchId: BRANCH })), manager: false, write: true },
    { name: 'GET /api/dashboard/favorites', call: () => dashboardRoute.GET(get('/api/dashboard/favorites')), manager: true, write: false },
];

beforeEach(() => {
    jest.clearAllMocks();
    process.env.FAVORITES_ENABLED = 'true';
    rpc = jest.fn(async (name: string) => ({ data: okResult(name), error: null }));
    user = { id: CLIENT };
    jest.mocked(getServiceClient).mockReturnValue({ rpc, from: jest.fn() } as never);
    jest.mocked(createRequestSupabaseClient).mockImplementation(async () => ({
        auth: { getUser: jest.fn(async () => ({ data: { user }, error: user ? null : { message: 'no session' } })) },
    }) as never);
    jest.mocked(getBizContextForManagers).mockResolvedValue({ userId: 'manager-user', bizId: BIZ } as never);
    headers.mockResolvedValue(new Headers());
    getLocaleFromCookieServer.mockResolvedValue(null);
});

afterEach(() => {
    delete process.env.FAVORITES_ENABLED;
});

describe('gates', () => {
    test('five route handlers', () => expect(ROUTES).toHaveLength(5));

    test.each(ROUTES)('$name: 503 service_unavailable before auth while FAVORITES_ENABLED is off', async (route) => {
        delete process.env.FAVORITES_ENABLED;
        const response = await route.call();
        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({ ok: false, error: 'service_unavailable', message: serverFavoritesRu['server.favorites.unavailable'] });
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(response.headers.get('Retry-After')).toBe('5');
        expect(createRequestSupabaseClient).not.toHaveBeenCalled();
        expect(getBizContextForManagers).not.toHaveBeenCalled();
        expect(rpc).not.toHaveBeenCalled();
    });

    test.each(ROUTES)('$name: 2xx, no-store, the right actor, writes rate-limited', async (route) => {
        const response = await route.call();
        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect((await response.json()).ok).toBe(true);
        const args = rpc.mock.calls[0]?.[1] ?? {};
        if (route.manager) {
            expect(args).toEqual({ p_biz: BIZ });
            expect(createRequestSupabaseClient).not.toHaveBeenCalled();
        } else {
            expect(args.p_client).toBe(CLIENT);
            expect(getBizContextForManagers).not.toHaveBeenCalled();
        }
        if (route.write) expect(withRateLimit).toHaveBeenCalledWith(expect.any(Request), { maxRequests: 30, windowMs: 60000, perSession: true }, expect.any(Function), expect.stringMatching(/^\/api\/me\/favorites/));
        else expect(withRateLimit).not.toHaveBeenCalled();
    });

    test.each(ROUTES.filter((route) => !route.manager))('$name: no session → 401 unauthorized, no RPC', async (route) => {
        user = null;
        const response = await route.call();
        expect(response.status).toBe(401);
        expect(await response.json()).toEqual({ ok: false, error: 'unauthorized', message: serverFavoritesRu['server.favorites.unauthorized'] });
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(rpc).not.toHaveBeenCalled();
    });

    test('not a manager: 403 from the manager context, no RPC', async () => {
        jest.mocked(getBizContextForManagers).mockRejectedValue(new BizAccessError('NO_BIZ_ACCESS'));
        const response = await dashboardRoute.GET(get('/api/dashboard/favorites'));
        expect(response.status).toBe(403);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('a rate-limit refusal also carries Cache-Control: private, no-store', async () => {
        jest.mocked(withRateLimit).mockResolvedValueOnce(NextResponse.json({ ok: false, error: 'rate_limit_exceeded' }, { status: 429 }));
        const response = await branchRoute.PUT(send('PUT', `/api/me/favorites/${BRANCH}`), params({ branchId: BRANCH }));
        expect(response.status).toBe(429);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    });

    test.each(['PUT', 'DELETE'] as const)('%s with a branch id that is not a UUID → 400 validation before auth', async (method) => {
        const response = await branchRoute[method](send(method, '/api/me/favorites/x'), params({ branchId: 'x' }));
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ ok: false, error: 'validation', message: serverFavoritesRu['server.favorites.invalid'] });
        expect(createRequestSupabaseClient).not.toHaveBeenCalled();
        expect(rpc).not.toHaveBeenCalled();
    });
});

describe('arguments and shapes', () => {
    test('list: camelCase items with the limit, nothing else', async () => {
        const body = await (await listRoute.GET(get('/api/me/favorites'))).json();
        expect(rpc).toHaveBeenCalledWith('favorite_list', { p_client: CLIENT });
        expect(body.data).toEqual({
            items: [item, { ...item, branchId: BRANCH2, bookable: false, lastVisitAt: null, branch: { name: 'Архив', address: null, isActive: false } }],
            limit: 100,
        });
        expect(JSON.stringify(body)).not.toContain('secret');
        expect(JSON.stringify(body)).not.toContain('+996');
    });

    test('ids', async () => {
        const body = await (await idsRoute.GET(get('/api/me/favorites/ids'))).json();
        expect(rpc).toHaveBeenCalledWith('favorite_branch_ids', { p_client: CLIENT });
        expect(body.data).toEqual({ branchIds: [BRANCH, BRANCH2] });
    });

    test('add and remove: the branch in lower case, the toggle shapes', async () => {
        const upper = BRANCH.toUpperCase();
        const added = await (await branchRoute.PUT(send('PUT', `/api/me/favorites/${upper}`), params({ branchId: upper }))).json();
        expect(rpc).toHaveBeenCalledWith('favorite_add', { p_client: CLIENT, p_branch: BRANCH });
        expect(added.data).toEqual({ favorite: true, added: true, count: 3 });
        const removed = await (await branchRoute.DELETE(send('DELETE', `/api/me/favorites/${BRANCH}`), params({ branchId: BRANCH }))).json();
        expect(rpc).toHaveBeenLastCalledWith('favorite_remove', { p_client: CLIENT, p_branch: BRANCH });
        expect(removed.data).toEqual({ favorite: false, removed: false, count: 2 });
    });

    test('owner stats: no names, branches with 0 omitted', async () => {
        rpc.mockResolvedValueOnce({ data: { total: 4, branches: [{ branch_id: BRANCH, count: 4 }, { branch_id: BRANCH2, count: 0 }] }, error: null });
        const body = await (await dashboardRoute.GET(get('/api/dashboard/favorites'))).json();
        expect(rpc).toHaveBeenCalledWith('business_favorite_stats', { p_biz: BIZ });
        expect(body.data).toEqual({ total: 4, branches: [{ branchId: BRANCH, count: 4 }] });
    });

    test('an unexpected result shape is 500 internal, logged', async () => {
        rpc.mockResolvedValueOnce({ data: { items: [{ branch_id: BRANCH }] }, error: null });
        const response = await listRoute.GET(get('/api/me/favorites'));
        expect(response.status).toBe(500);
        expect(logError).toHaveBeenCalled();
    });

    test('a client that throws is 503 favorite_busy', async () => {
        rpc.mockRejectedValueOnce(new Error('socket hang up'));
        const response = await idsRoute.GET(get('/api/me/favorites/ids'));
        expect(response.status).toBe(503);
        expect((await response.json()).error).toBe('favorite_busy');
    });
});

describe('the error table (CONTRACT §3A)', () => {
    const DICTIONARIES = { ru: serverFavoritesRu, ky: serverFavoritesKy, en: serverFavoritesEn } as const;
    const add = () => branchRoute.PUT(send('PUT', `/api/me/favorites/${BRANCH}`), params({ branchId: BRANCH }));

    describe.each(['ru', 'ky', 'en'] as const)('in %s', (locale) => {
        beforeEach(() => headers.mockResolvedValue(new Headers(locale === 'ru' ? {} : { 'x-kezek-locale': locale })));

        test('FAVORITE_LIMIT → 409 favorite_limit with { limit }', async () => {
            rpc.mockResolvedValue({ data: { ok: false, error: 'FAVORITE_LIMIT', limit: 100 }, error: null });
            const response = await add();
            expect(response.status).toBe(409);
            expect(await response.json()).toEqual({
                ok: false, error: 'favorite_limit', message: DICTIONARIES[locale]['server.favorites.limit'].replace('{limit}', '100'), details: { limit: 100 },
            });
        });

        test.each([
            ['FAVORITE_BRANCH_NOT_FOUND', 'P0002', 404, 'not_found', 'server.favorites.notFound'],
            ['FAVORITE_INVALID', '22023', 400, 'validation', 'server.favorites.invalid'],
            ['canceling statement due to lock timeout', '55P03', 503, 'favorite_busy', 'server.favorites.busy'],
            ['could not serialize', '40001', 503, 'favorite_busy', 'server.favorites.busy'],
            ['SOME_CONFLICT', 'PT409', 503, 'favorite_busy', 'server.favorites.busy'],
        ] as const)('raised %s (%s) → %i %s', async (message, code, status, error, key) => {
            rpc.mockResolvedValue({ data: null, error: { message, code } });
            const response = await add();
            expect(response.status).toBe(status);
            expect(await response.json()).toEqual({ ok: false, error, message: DICTIONARIES[locale][key] });
            expect(response.headers.get('Retry-After')).toBe(status === 503 ? '5' : null);
        });

        test.each(['PGRST202', '42883', '42P01'])('the migration is not applied yet (%s) → 503 service_unavailable, not logged', async (code) => {
            rpc.mockResolvedValue({ data: null, error: { message: 'function public.favorite_list does not exist: secret', code } });
            const response = await listRoute.GET(get('/api/me/favorites'));
            expect(response.status).toBe(503);
            expect(await response.json()).toEqual({ ok: false, error: 'service_unavailable', message: DICTIONARIES[locale]['server.favorites.unavailable'] });
            expect(logError).not.toHaveBeenCalled();
        });

        test('anything else → 500 internal, logged without data', async () => {
            rpc.mockResolvedValue({ data: null, error: { message: 'internal failure: secret', code: 'XX000' } });
            const response = await listRoute.GET(get('/api/me/favorites'));
            expect(response.status).toBe(500);
            const body = await response.json();
            expect(body).toEqual({ ok: false, error: 'internal', message: DICTIONARIES[locale]['server.favorites.failed'] });
            expect(JSON.stringify(jest.mocked(logError).mock.calls)).not.toContain('secret');
        });

        test('no session → 401 in the language of the request', async () => {
            user = null;
            const response = await idsRoute.GET(get('/api/me/favorites/ids'));
            expect(await response.json()).toEqual({ ok: false, error: 'unauthorized', message: DICTIONARIES[locale]['server.favorites.unauthorized'] });
        });
    });
});

describe('readBusinessFavoritesTotal (dashboard home)', () => {
    test('the total when on; null when off, on an error or a bad shape — never throws', async () => {
        expect(await readBusinessFavoritesTotal({ rpc } as never, BIZ)).toBe(4);
        expect(rpc).toHaveBeenCalledWith('business_favorite_stats', { p_biz: BIZ });
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'timeout', code: '57014' } });
        expect(await readBusinessFavoritesTotal({ rpc } as never, BIZ)).toBeNull();
        rpc.mockResolvedValueOnce({ data: { total: 'many' }, error: null });
        expect(await readBusinessFavoritesTotal({ rpc } as never, BIZ)).toBeNull();
        rpc.mockRejectedValueOnce(new Error('down'));
        expect(await readBusinessFavoritesTotal({ rpc } as never, BIZ)).toBeNull();
        delete process.env.FAVORITES_ENABLED;
        rpc.mockClear();
        expect(await readBusinessFavoritesTotal({ rpc } as never, BIZ)).toBeNull();
        expect(rpc).not.toHaveBeenCalled();
    });
});
