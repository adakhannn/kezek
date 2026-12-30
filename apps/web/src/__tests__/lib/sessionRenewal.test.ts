/** The renewal of a session (lib/sessionRenewal) with the real client of Supabase: only its answers over the network are made up. */
import { AUTH_COOKIE, ME, cookieOf, sessionIn, sessionOf } from '@/__tests__/helpers/heldSession';
import { logWarn } from '@/lib/log';
import { isRenewalDue, renewSession } from '@/lib/sessionRenewal';

jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn(), logDebug: jest.fn() }));

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const refusal = (status: number, code: string) => answer(status, { code: status, error_code: code, msg: code });
const network = jest.fn();
const realFetch = global.fetch;

const HOUR = 60 * 60_000;
const runOut = () => sessionOf(ME, { endsIn: -HOUR });
const held = (session: unknown = runOut()) => [
    { name: 'kezek_lang', value: 'ky' }, { name: `${AUTH_COOKIE}.0`, value: cookieOf(session).slice(0, 200) }, { name: `${AUTH_COOKIE}.1`, value: cookieOf(session).slice(200) },
];

beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = network as unknown as typeof fetch;
});
afterEach(() => {
    global.fetch = realFetch;
    jest.useRealTimers();
});

test('one that is still good is left alone, and nobody is asked', async () => {
    await expect(renewSession(held(sessionOf(ME)))).resolves.toEqual([]);
    await expect(renewSession([{ name: 'kezek_lang', value: 'ky' }])).resolves.toEqual([]);
    expect(network).not.toHaveBeenCalled();
});

test('one that has run out is renewed: the new cookies, the parts of the former gone', async () => {
    network.mockResolvedValue(answer(200, sessionOf(ME, { refreshToken: 'renewed' })));
    const changes = await renewSession(held());
    expect(network).toHaveBeenCalledTimes(1);
    expect(String(network.mock.calls[0][0])).toBe('https://test.supabase.co/auth/v1/token?grant_type=refresh_token');
    expect(JSON.parse(network.mock.calls[0][1].body)).toEqual({ refresh_token: 'held' });

    const written = changes.filter(({ value }) => value);
    expect(sessionIn(written.map(({ value }) => value).join('')).refresh_token).toBe('renewed');
    for (const { options } of written) expect(options).toMatchObject({ path: '/', sameSite: 'lax', maxAge: 400 * 24 * 60 * 60 });
    expect(changes.filter(({ value }) => !value).every(({ name, options }) => name.startsWith(AUTH_COOKIE) && options.maxAge === 0)).toBe(true);
    expect(changes.some(({ name }) => name === 'kezek_lang')).toBe(false);
});

test.each<[string, number, string]>([
    ['the token is unknown', 400, 'refresh_token_not_found'],
    ['it was used up long ago', 400, 'refresh_token_already_used'],
    ['the session was ended on another device', 403, 'session_not_found'],
    ['the account is blocked', 403, 'user_banned'],
])('%s: the browser forgets the session, and a sign-in under way with it', async (_name, status, code) => {
    network.mockResolvedValue(refusal(status, code));
    const names = [`${AUTH_COOKIE}.0`, `${AUTH_COOKIE}.1`, `${AUTH_COOKIE}-code-verifier`];
    const changes = await renewSession([...held(), { name: `${AUTH_COOKIE}-code-verifier`, value: 'x' }]);
    expect(changes).toEqual(names.map((name) => ({ name, value: '', options: { path: '/', maxAge: 0 } })));
    expect(logWarn).not.toHaveBeenCalled();
});

// supabase-js throws the session away for these as well: it has signed people out who were signed in (B-119).
test.each<[string, number, string]>([
    ['too many questions', 429, 'over_request_rate_limit'],
    ['the same session is being renewed by many at once', 409, 'conflict'],
    ['too slow', 408, 'request_timeout'],
])('%s: nobody has said that it is over, and the browser keeps it', async (_name, status, code) => {
    network.mockResolvedValue(refusal(status, code));
    await expect(renewSession(held())).resolves.toEqual([]);
    expect(logWarn).toHaveBeenCalledTimes(1);
});

test('no connection to Supabase Auth: the browser keeps the session', async () => {
    jest.useFakeTimers();
    network.mockRejectedValue(new TypeError('fetch failed'));
    const renewal = renewSession(held());
    await jest.advanceTimersByTimeAsync(60_000);
    await expect(renewal).resolves.toEqual([]);
    expect(logWarn).toHaveBeenCalledTimes(1);
});

test('the renewal is due as early as supabase-js itself renews', () => {
    expect(isRenewalDue(Date.now() + 100_000)).toBe(false);
    expect(isRenewalDue(Date.now() + 80_000)).toBe(true);
    expect(isRenewalDue(0)).toBe(true);
});
