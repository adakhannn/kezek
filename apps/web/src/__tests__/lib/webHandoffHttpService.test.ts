jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn() }));
jest.mock('@/lib/env', () => ({ getSiteOrigin: () => 'https://kelchi.kg' }));
jest.mock('@/lib/verifiedIdentitySession', () => ({ signInBrowser: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn() }));

import { NextResponse } from 'next/server';

import { viewerAnswer } from '@/__tests__/helpers/viewerAnswer';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import type { WebHandoffStore } from '@/lib/webHandoff';
import { runCreateWebHandoffHttp, runRedeemWebHandoffHttp } from '@/lib/webHandoffHttpService';

function mapStore(): WebHandoffStore {
    const data = new Map<string, string>();
    return {
        put: async (key, value) => { if (data.has(key)) return false; data.set(key, value); return true; },
        take: async (key) => { const value = data.get(key) ?? null; data.delete(key); return value; },
    };
}

const post = (body: unknown = { next: '/select-business' }) => new Request('https://kelchi.kg/api/auth/web-handoff', {
    method: 'POST', headers: { authorization: 'Bearer app-token', 'content-type': 'application/json' }, body: JSON.stringify(body),
});
/** A session of the account that is asked for, and what the database knows about it. */
const signInAs = (account: Record<string, unknown> = {}) => jest.fn(async (userId: string) => ({
    supabase: { rpc: async () => ({ data: viewerAnswer(userId, account), error: null }) } as never,
    keepSession: (response: NextResponse) => { response.cookies.set('sb-session', userId); return response; },
}));
const get = (code: string) => new Request(`https://kelchi.kg/auth/handoff?code=${encodeURIComponent(code)}`);

beforeEach(() => {
    jest.mocked(resolveRequestAuthContext).mockResolvedValue({ user: { id: 'user-1' }, supabase: {}, authSource: 'bearer' } as never);
});

test('an app session gets a one-time URL that signs the browser in with its own session', async () => {
    const store = mapStore();
    const signIn = signInAs();

    const created = await runCreateWebHandoffHttp(post(), { store });
    expect(created.status).toBe(200);
    expect(created.headers.get('cache-control')).toBe('no-store');
    const { url } = await created.json();
    const handoff = new URL(url);
    expect(`${handoff.origin}${handoff.pathname}`).toBe('https://kelchi.kg/auth/handoff');
    // The app's own tokens never appear in the URL it opens.
    expect(url).not.toContain('app-token');

    const redeemed = await runRedeemWebHandoffHttp(get(handoff.searchParams.get('code')!), { store, signIn });
    expect(signIn).toHaveBeenCalledWith('user-1');
    // Straight to the page, the session is in the cookies of this very answer and no token stands in the address (W-008).
    expect(redeemed.headers.get('location')).toBe('https://kelchi.kg/select-business');
    expect(redeemed.cookies.get('sb-session')?.value).toBe('user-1');
    expect(redeemed.headers.get('referrer-policy')).toBe('no-referrer');

    const replay = await runRedeemWebHandoffHttp(get(handoff.searchParams.get('code')!), { store, signIn });
    expect(replay.headers.get('location')).toBe('https://kelchi.kg/auth/sign-in?error=handoff_expired');
    expect(replay.cookies.get('sb-session')).toBeUndefined();
    expect(signIn).toHaveBeenCalledTimes(1);
});

test('an app that names no page opens the cabinet of the person', async () => {
    const store = mapStore();
    const { url } = await (await runCreateWebHandoffHttp(post({}), { store })).json();
    const opened = await runRedeemWebHandoffHttp(get(new URL(url).searchParams.get('code')!), { store, signIn: signInAs({ administrator: true }) });
    expect(opened.headers.get('location')).toBe('https://kelchi.kg/administrator');
});

test('creation requires a signed-in caller', async () => {
    jest.mocked(resolveRequestAuthContext).mockResolvedValue(NextResponse.json({ ok: false }, { status: 401 }));
    expect((await runCreateWebHandoffHttp(post(), { store: mapStore() })).status).toBe(401);
});

test('creation rejects unknown fields and reports a missing store as unavailable', async () => {
    expect((await runCreateWebHandoffHttp(post({ next: '/', userId: 'someone-else' }), { store: mapStore() })).status).toBe(400);
    expect((await runCreateWebHandoffHttp(post(), { store: null })).status).toBe(503);
});

test('redemption failures send the browser to sign-in without issuing a session', async () => {
    const signIn = jest.fn();
    const unavailable = await runRedeemWebHandoffHttp(get('a'.repeat(43)), { store: null, signIn });
    expect(unavailable.headers.get('location')).toBe('https://kelchi.kg/auth/sign-in?error=handoff_unavailable');

    const broken: WebHandoffStore = { put: async () => true, take: async () => { throw new Error('redis down'); } };
    const storeDown = await runRedeemWebHandoffHttp(get('a'.repeat(43)), { store: broken, signIn });
    expect(storeDown.headers.get('location')).toBe('https://kelchi.kg/auth/sign-in?error=handoff_unavailable');
    expect(signIn).not.toHaveBeenCalled();
});

test('a failed session issue is reported, not turned into a half sign-in', async () => {
    const store = mapStore();
    const { url } = await (await runCreateWebHandoffHttp(post(), { store })).json();
    const signIn = jest.fn().mockRejectedValue(new Error('auth down'));

    const response = await runRedeemWebHandoffHttp(get(new URL(url).searchParams.get('code')!), { store, signIn });

    expect(response.headers.get('location')).toBe('https://kelchi.kg/auth/sign-in?error=handoff_failed');
});
