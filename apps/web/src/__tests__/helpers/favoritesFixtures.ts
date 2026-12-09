import type { FavoriteItem } from '@shared-client/favorites';

/** Response stubs in the shapes of favorites CONTRACT §3A / return reminders §3B (`S(value)` / error body). */
export type StubReply = { status: number; body: unknown; delay?: Promise<void> };

export const ok = (data: unknown, status = 200): StubReply => ({ status, body: { ok: true, data } });
export const fail = (status: number, error: string, message = '', details?: unknown): StubReply => ({ status, body: { ok: false, error, message, details } });
export const NETWORK = Symbol('network');

type Route = StubReply | typeof NETWORK | ((body: unknown) => StubReply | typeof NETWORK);

/**
 * A fetch mock answering by `METHOD path` (first match wins; a route with a queue answers in order and
 * keeps its last answer). Unknown requests answer 404 without a route, as an older server would.
 */
export function routedFetch(routes: Record<string, Route | Route[]>) {
    const calls: { method: string; url: string; body: unknown }[] = [];
    const queues = new Map<string, Route[]>();
    for (const [key, value] of Object.entries(routes)) queues.set(key, Array.isArray(value) ? [...value] : [value]);
    const mock = jest.fn(async (input: string, init?: RequestInit) => {
        const method = (init?.method ?? 'GET').toUpperCase();
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ method, url: input, body });
        const queue = queues.get(`${method} ${input}`);
        let route: Route | undefined;
        if (queue && queue.length > 0) route = queue.length > 1 ? queue.shift() : queue[0];
        const reply = typeof route === 'function' ? route(body) : route ?? { status: 404, body: { ok: false, error: 'not_found_route' } };
        if (reply === NETWORK) throw new TypeError('Failed to fetch');
        if (reply.delay) await reply.delay;
        return {
            ok: reply.status < 400,
            status: reply.status,
            json: async () => reply.body,
            headers: { get: () => null },
        } as unknown as Response;
    });
    global.fetch = mock as unknown as typeof fetch;
    return { mock, calls, set: (key: string, value: Route | Route[]) => queues.set(key, Array.isArray(value) ? [...value] : [value]) };
}

export const BRANCH_A = '11111111-1111-4111-8111-111111111111';
export const BRANCH_B = '22222222-2222-4222-8222-222222222222';
export const BRANCH_C = '33333333-3333-4333-8333-333333333333';

export function favoriteItem(patch: Partial<FavoriteItem> = {}): FavoriteItem {
    return {
        branchId: BRANCH_A,
        bizId: 'biz-1',
        business: { slug: 'barber-x', name: 'Barber X', logoUrl: null, coverUrl: null, reviewAvg: 4.8, reviewCount: 12 },
        branch: { name: 'Центр', address: 'ул. Ленина, 1', isActive: true },
        bookable: true,
        lastVisitAt: null,
        addedAt: '2026-12-01T10:00:00Z',
        ...patch,
    };
}
