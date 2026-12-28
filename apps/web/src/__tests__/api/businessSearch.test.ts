import { GET } from '@/app/api/businesses/search/route';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({ RateLimitConfigs: { read: {} }, withRateLimit: (_request: Request, _config: unknown, run: () => unknown) => run() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAnonClient: jest.fn() }));

/** The search of the join request («Я работаю в заведении»). */
test('approved businesses of the catalogue only: a place that opens by its link is not offered to strangers', async () => {
    const calls: unknown[][] = [];
    const query: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'order', 'limit', 'or']) query[method] = (...args: unknown[]) => { calls.push([method, ...args]); return query; };
    query.then = (resolve: (value: unknown) => unknown) => resolve({ data: [{ id: 'b', name: 'Салон', slug: null }], error: null });
    jest.mocked(createSupabaseAnonClient).mockReturnValue({ from: () => query } as never);

    const response = await GET(new Request('http://localhost/api/businesses/search?q=сал'));

    expect(await response.json()).toEqual({ ok: true, items: [{ id: 'b', name: 'Салон', slug: null }] });
    expect(calls).toEqual(expect.arrayContaining([['eq', 'is_approved', true], ['eq', 'in_catalog', true]]));
});
