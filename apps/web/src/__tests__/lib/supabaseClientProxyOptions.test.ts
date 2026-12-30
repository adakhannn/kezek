import { AUTH_COOKIE, ME, cookieOf, sessionOf } from '../helpers/heldSession';

const createBrowserClient = jest.fn(() => ({}));
jest.mock('@supabase/ssr', () => ({ ...jest.requireActual('@supabase/ssr'), createBrowserClient }));

const PROXY_ENV = 'NEXT_PUBLIC_SUPABASE_PROXY_URL';

afterEach(() => {
    delete process.env[PROXY_ENV];
    createBrowserClient.mockClear();
    jest.resetModules();
});

function loadClient() {
    jest.isolateModules(() => {
        require('@/lib/supabaseClient');
    });
}

test('without a proxy URL the browser client asks the project itself, and a busy Supabase Auth ends no session (B-119)', async () => {
    loadClient();
    expect(createBrowserClient).toHaveBeenCalledTimes(1);
    const [url, key, options] = createBrowserClient.mock.calls[0] as unknown as [string, string, { global: { fetch: typeof fetch } }];
    expect([url, key]).toEqual(['https://test.supabase.co', 'test-anon-key']);
    const network = jest.fn(async () => new Response('{}', { status: 429 }));
    global.fetch = network as unknown as typeof fetch;
    const renewal = `${url}/auth/v1/token?grant_type=refresh_token`;
    const statusOf = async (input: string) => (await options.global.fetch(input, { method: 'POST' })).status;
    // The session is in the cookie of the page: one that has run out must not be lost, with one that still works nobody needs to wait.
    for (const [endsIn, status] of [[-60_000, 503], [60_000, 429]]) {
        Object.assign(global, { document: { cookie: `kezek_lang=ky; ${AUTH_COOKIE}=${cookieOf(sessionOf(ME, { endsIn }))}` } });
        await expect(statusOf(renewal)).resolves.toBe(status);
    }
    await expect(statusOf(`${url}/auth/v1/otp`)).resolves.toBe(429);
    delete (global as { document?: unknown }).document;
    expect(network.mock.calls.map(([input]: unknown[]) => input)).toEqual([renewal, renewal, `${url}/auth/v1/otp`]);
});

test('with a proxy URL the client keeps the project URL (same cookie name) and gets a proxy fetch', () => {
    process.env[PROXY_ENV] = 'https://kelchi.kg/sb';
    loadClient();
    const [url, key, options] = createBrowserClient.mock.calls[0] as unknown as [string, string, { global: { fetch: unknown } }];
    expect(url).toBe('https://test.supabase.co');
    expect(key).toBe('test-anon-key');
    expect(typeof options.global.fetch).toBe('function');
});
