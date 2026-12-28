import { createClient } from '@supabase/supabase-js';

import { getUserAndReadAhead, readBearerToken } from '@/lib/callerAhead';

const mockHeaders = jest.fn();
jest.mock('next/headers', () => ({ headers: () => mockHeaders() }));

const ME = '11111111-1111-4111-8111-111111111111';
const STRANGER = '22222222-2222-4222-8222-222222222222';
const tokenOf = (payload: unknown) => `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;

function client(token: string | null, user: { id: string } | null = { id: ME }) {
    return {
        auth: {
            getSession: jest.fn().mockResolvedValue({ data: { session: token ? { access_token: token } : null }, error: null }),
            getUser: jest.fn().mockResolvedValue({ data: { user }, error: user ? null : { message: 'rejected' } }),
        },
    };
}

const read = jest.fn(async (userId: string) => ({ of: userId }));
const ask = (supabase: ReturnType<typeof client>, readAhead: (userId: string) => Promise<unknown> = read) => getUserAndReadAhead(supabase as never, readAhead);

beforeEach(() => {
    jest.clearAllMocks();
    mockHeaders.mockResolvedValue(new Headers());
});

test('reads for the account of the session while Supabase Auth checks it', async () => {
    const supabase = client(tokenOf({ sub: ME }));
    let answerAuth: (value: unknown) => void = () => {};
    supabase.auth.getUser.mockReturnValueOnce(new Promise((resolve) => { answerAuth = resolve; }));

    const pending = ask(supabase);
    await new Promise((resolve) => setImmediate(resolve));
    expect(read).toHaveBeenCalledWith(ME);
    answerAuth({ data: { user: { id: ME } }, error: null });

    await expect(pending).resolves.toEqual({ data: { user: { id: ME } }, error: null, ahead: { of: ME } });
    expect(read).toHaveBeenCalledTimes(1);
});

test('the Bearer token of the mobile app wins over a cookie session', async () => {
    mockHeaders.mockResolvedValue(new Headers({ authorization: `Bearer ${tokenOf({ sub: ME })}` }));
    const supabase = client(tokenOf({ sub: STRANGER }));
    await expect(ask(supabase)).resolves.toMatchObject({ ahead: { of: ME } });
    expect(supabase.auth.getSession).not.toHaveBeenCalled();
});

test('what was read never leaves for an account that getUser() did not name', async () => {
    await expect(ask(client(tokenOf({ sub: STRANGER })))).resolves.toEqual({ data: { user: { id: ME } }, error: null, ahead: null });
    await expect(ask(client(tokenOf({ sub: ME }), null))).resolves.toEqual({ data: { user: null }, error: { message: 'rejected' }, ahead: null });
});

test.each([
    ['no session', null],
    ['not a token', 'garbage'],
    ['a payload that is not JSON', 'h.%%%.s'],
    ['a token without an account', tokenOf({ role: 'anon' })],
    ['an account that is not an id', tokenOf({ sub: "x' or 1=1" })],
])('%s: nothing is read ahead, the check itself goes on', async (_name, token) => {
    await expect(ask(client(token))).resolves.toEqual({ data: { user: { id: ME } }, error: null, ahead: null });
    expect(read).not.toHaveBeenCalled();
});

test('a failed read ahead is no answer: the caller reads the ordinary way', async () => {
    const supabase = client(tokenOf({ sub: ME }));
    await expect(ask(supabase, async () => { throw new Error('timeout'); })).resolves.toMatchObject({ data: { user: { id: ME } }, ahead: null });
    await expect(ask(supabase, () => { throw new Error('at once'); })).resolves.toMatchObject({ data: { user: { id: ME } }, ahead: null });
});

test('a failure of the check itself is passed on', async () => {
    const supabase = client(tokenOf({ sub: ME }));
    supabase.auth.getUser.mockRejectedValueOnce(new Error('network'));
    await expect(ask(supabase)).rejects.toThrow('network');
});

test('the check does not wait for the session to be read', async () => {
    const supabase = client(tokenOf({ sub: ME }));
    supabase.auth.getSession.mockReturnValueOnce(new Promise(() => {}));
    void ask(supabase);
    expect(supabase.auth.getUser).toHaveBeenCalledTimes(1);
});

// The real client: a sign-in that has run out is renewed by whoever looks at it first, and a failed renewal is forgotten together with the session.
test.each([
    ['a busy Supabase Auth', 429, 'over_request_rate_limit'],
    ['a sign-in that has been ended', 400, 'refresh_token_not_found'],
])('the sign-in could not be renewed, %s: the check says so itself', async (_name, status, code) => {
    const kept = new Map([['session', JSON.stringify({
        access_token: tokenOf({ sub: ME }), refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 1_000, user: { id: ME },
    })]]);
    const asked = jest.fn(async () => new Response(JSON.stringify({ code: status, error_code: code, msg: 'No' }), {
        status, headers: { 'content-type': 'application/json' },
    }));
    const supabase = createClient('https://auth.example.test', 'anon', {
        auth: {
            storageKey: 'session', persistSession: true, autoRefreshToken: false, detectSessionInUrl: false,
            storage: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); }, removeItem: (key) => { kept.delete(key); } },
        },
        global: { fetch: asked },
    });

    await expect(getUserAndReadAhead(supabase, read)).resolves.toMatchObject({ data: { user: null }, error: { status, code }, ahead: null });
    expect(asked).toHaveBeenCalledTimes(1);
    expect(read).not.toHaveBeenCalled();
});

test('outside a request there is no Bearer token', async () => {
    mockHeaders.mockRejectedValue(new Error('outside a request scope'));
    await expect(readBearerToken()).resolves.toBeNull();
    mockHeaders.mockResolvedValue(new Headers({ authorization: 'Basic abc' }));
    await expect(readBearerToken()).resolves.toBeNull();
});
