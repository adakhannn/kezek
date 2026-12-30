/** POST /api/auth/renew: the cookies of the session written by the server (W-007, B-118). */
import { cookies } from 'next/headers';

import { AUTH_COOKIE, ME, cookieOf, sessionIn, sessionOf } from '@/__tests__/helpers/heldSession';
import { POST } from '@/app/api/auth/renew/route';

// The real client of Supabase (jest.setup.js gives API tests an empty one): only its answers over the network are made up.
jest.mock('@supabase/ssr', () => jest.requireActual('@supabase/ssr'));
jest.mock('@supabase/supabase-js', () => jest.requireActual('@supabase/supabase-js'));
jest.mock('next/headers', () => ({ cookies: jest.fn(), headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn(), logDebug: jest.fn() }));

const network = jest.fn();
const realFetch = global.fetch;
const hold = (jar: Record<string, string>) => jest.mocked(cookies).mockResolvedValue({ getAll: () => Object.entries(jar).map(([name, value]) => ({ name, value })) } as never);
const written = (response: Response) => response.headers.getSetCookie();

beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = network as unknown as typeof fetch;
});
afterEach(() => { global.fetch = realFetch; });

test('a session that has run out comes back renewed, and nothing of it is in the answer itself', async () => {
    hold({ kezek_lang: 'ky', [AUTH_COOKIE]: cookieOf(sessionOf(ME, { endsIn: -1_000 })) });
    network.mockResolvedValue(new Response(JSON.stringify(sessionOf(ME, { refreshToken: 'renewed' })), { status: 200, headers: { 'content-type': 'application/json' } }));
    const response = await POST();
    expect(response.status).toBe(204);
    await expect(response.text()).resolves.toBe('');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const [cookie, ...others] = written(response).filter((text) => !/Max-Age=0/.test(text));
    expect(others).toEqual([]);
    expect(cookie).toMatch(/^sb-test-auth-token=base64-[\w-]+; Path=\/; .*Max-Age=34560000;.*SameSite=lax/);
    expect(cookie).not.toMatch(/HttpOnly/i);
    expect(sessionIn(cookie.slice(cookie.indexOf('=') + 1, cookie.indexOf(';'))).refresh_token).toBe('renewed');
});

test('one that the page has just renewed is written once more as it is; a sign-in under way is not', async () => {
    const text = cookieOf(sessionOf(ME));
    hold({ [`${AUTH_COOKIE}.0`]: text.slice(0, 100), [`${AUTH_COOKIE}.1`]: text.slice(100), [`${AUTH_COOKIE}-code-verifier`]: 'x', kezek_lang: 'ky' });
    const response = await POST();
    expect(network).not.toHaveBeenCalled();
    expect(written(response).map((cookie) => cookie.split(';')[0])).toEqual([`${AUTH_COOKIE}.0=${text.slice(0, 100)}`, `${AUTH_COOKIE}.1=${text.slice(100)}`]);
    for (const cookie of written(response)) expect(cookie).toMatch(/Path=\/;.*Max-Age=34560000;.*SameSite=lax/);
});

test('an ended one is taken away, and somebody without a session gets nothing', async () => {
    hold({ [AUTH_COOKIE]: cookieOf(sessionOf(ME, { endsIn: -1_000 })) });
    network.mockResolvedValue(new Response(JSON.stringify({ error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' }), { status: 400, headers: { 'content-type': 'application/json' } }));
    expect(written(await POST())).toEqual([expect.stringMatching(/^sb-test-auth-token=; Path=\/;.*Max-Age=0/)]);

    hold({ kezek_lang: 'ky' });
    network.mockClear();
    const response = await POST();
    expect(response.status).toBe(204);
    expect(written(response)).toEqual([]);
    expect(network).not.toHaveBeenCalled();
});
