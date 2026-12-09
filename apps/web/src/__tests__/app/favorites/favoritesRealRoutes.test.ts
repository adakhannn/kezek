/**
 * The site's favorites store against the real route modules (favorites CONTRACT §3A, §5A): the probe, the
 * writes and the refusals go through app/api/me/favorites/** with only the database and the session mocked,
 * so a change of the server's shapes or codes breaks this test, not the hearts in production.
 */
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/requestAuthContext', () => ({ createRequestSupabaseClient: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({
    RateLimitConfigs: { normal: { maxRequests: 30, windowMs: 60000, perSession: true } },
    withRateLimit: jest.fn(async (_req: Request, _config: unknown, handler: () => Promise<Response>) => handler()),
}));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));

import { serverFavoritesRu } from '@/app/_components/i18n/dictionaries/serverFavorites.ru';
import {
    ensureFavoritesLoaded,
    getFavoritesState,
    resetFavoritesStore,
    setFavorite,
} from '@/app/_components/favorites/favoritesStore';
import * as branchRoute from '@/app/api/me/favorites/[branchId]/route';
import * as idsRoute from '@/app/api/me/favorites/ids/route';
import { createRequestSupabaseClient } from '@/lib/requestAuthContext';
import { getServiceClient } from '@/lib/supabaseService';

const CLIENT = '22222222-2222-4222-8222-222222222222';
const BRANCH = '55555555-5555-4555-8555-555555555555';
const OTHER = '66666666-6666-4666-8666-666666666666';

let rpc: jest.Mock;
let user: { id: string } | null;
const t = (key: string) => key;

/** fetch → the route module of that path, as the browser would reach it. */
async function routeFetch(input: string, init?: RequestInit): Promise<Response> {
    const method = init?.method ?? 'GET';
    const request = new Request(`http://localhost${input}`, { method });
    if (input === '/api/me/favorites/ids') return idsRoute.GET(request);
    const match = input.match(/^\/api\/me\/favorites\/([^/]+)$/);
    if (match && (method === 'PUT' || method === 'DELETE')) {
        return branchRoute[method](request, { params: Promise.resolve({ branchId: decodeURIComponent(match[1]) }) });
    }
    throw new Error(`no route for ${method} ${input}`);
}

beforeEach(() => {
    resetFavoritesStore();
    process.env.FAVORITES_ENABLED = 'true';
    user = { id: CLIENT };
    rpc = jest.fn(async (name: string) => {
        if (name === 'favorite_branch_ids') return { data: [OTHER], error: null };
        if (name === 'favorite_add') return { data: { ok: true, added: true, count: 2 }, error: null };
        if (name === 'favorite_remove') return { data: { ok: true, removed: true, count: 0 }, error: null };
        return { data: null, error: null };
    });
    jest.mocked(getServiceClient).mockReturnValue({ rpc, from: jest.fn() } as never);
    jest.mocked(createRequestSupabaseClient).mockImplementation(async () => ({
        auth: { getUser: jest.fn(async () => ({ data: { user }, error: user ? null : { message: 'no session' } })) },
    }) as never);
    global.fetch = jest.fn(routeFetch) as unknown as typeof fetch;
});

afterEach(() => {
    delete process.env.FAVORITES_ENABLED;
});

test('flag off: the probe hides every heart', async () => {
    delete process.env.FAVORITES_ENABLED;
    expect(await ensureFavoritesLoaded()).toBe('off');
});

test('signed out: 401 means the feature is on (hearts lead to sign-in)', async () => {
    user = null;
    expect(await ensureFavoritesLoaded()).toBe('anon');
});

test('signed in: ids, add and remove through the routes', async () => {
    expect(await ensureFavoritesLoaded()).toBe('ready');
    expect([...getFavoritesState().ids]).toEqual([OTHER]);
    expect(await setFavorite(BRANCH, true, t)).toBe(true);
    expect(rpc).toHaveBeenCalledWith('favorite_add', { p_client: CLIENT, p_branch: BRANCH });
    expect(getFavoritesState().ids.has(BRANCH)).toBe(true);
    expect(await setFavorite(OTHER, false, t)).toBe(true);
    expect(rpc).toHaveBeenCalledWith('favorite_remove', { p_client: CLIENT, p_branch: OTHER });
    expect([...getFavoritesState().ids]).toEqual([BRANCH]);
});

test('the limit: rolled back, the server text in the toast', async () => {
    await ensureFavoritesLoaded();
    rpc.mockResolvedValueOnce({ data: { ok: false, error: 'FAVORITE_LIMIT', limit: 100 }, error: null });
    expect(await setFavorite(BRANCH, true, t)).toBe(false);
    expect(getFavoritesState().ids.has(BRANCH)).toBe(false);
    expect(getFavoritesState().toasts.map((toast) => toast.message)).toEqual([
        serverFavoritesRu['server.favorites.limit'].replace('{limit}', '100'),
    ]);
});

test('a closed branch (P0002) is rolled back with the «not found» text', async () => {
    await ensureFavoritesLoaded();
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'FAVORITE_BRANCH_NOT_FOUND', code: 'P0002' } });
    expect(await setFavorite(BRANCH, true, t)).toBe(false);
    // 404 `not_found` is a real answer, not «feature off»: hearts stay.
    expect(getFavoritesState().status).toBe('ready');
    expect(getFavoritesState().toasts.map((toast) => toast.message)).toEqual([serverFavoritesRu['server.favorites.notFound']]);
});
