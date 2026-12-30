/** @jest-environment jsdom */
import type { AuthChangeEvent } from '@supabase/supabase-js';
import { headers } from 'next/headers';

import { SessionRenewal } from '@/app/_components/SessionRenewal';
import { onAuthChange } from '@/lib/browserSession';
import { EARLY_RENEWAL_SCRIPT, earlyRenewalDone } from '@/lib/earlyRenewal';

// The page was not held up for the renewal of the session: its first words ask for the cookies (W-007).
jest.mock('next/headers', () => ({ headers: jest.fn() }));
const mockSubscribe = jest.fn((_listener: (event: AuthChangeEvent) => void) => ({ data: { subscription: { unsubscribe: jest.fn() } } }));
jest.mock('@/lib/supabaseClient', () => ({ supabase: { auth: { onAuthStateChange: (listener: (event: AuthChangeEvent) => void) => mockSubscribe(listener) } } }));

const page = window as Window & { __kezekRenewal?: Promise<unknown> };
const settle = async () => { for (let n = 0; n < 10; n += 1) await Promise.resolve(); };
const runScript = () => new Function(EARLY_RENEWAL_SCRIPT)();

beforeEach(() => {
    jest.clearAllMocks();
    delete page.__kezekRenewal;
});
afterEach(() => jest.useRealTimers());

test('only a page that the middleware let through begins with the question', async () => {
    jest.mocked(headers).mockResolvedValue(new Headers({ 'x-kezek-renewal-left': '1' }) as never);
    const script = await SessionRenewal();
    expect(script?.type).toBe('script');
    expect(script?.props.dangerouslySetInnerHTML).toEqual({ __html: EARLY_RENEWAL_SCRIPT });
    jest.mocked(headers).mockResolvedValue(new Headers() as never);
    await expect(SessionRenewal()).resolves.toBeNull();
});

test('the script asks once and never throws; leaving the page calls the question off', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    runScript();
    // No `keepalive`: an answer that outlives the page could bring back a session that has just been ended.
    expect(jest.mocked(global.fetch).mock.calls).toEqual([['/api/auth/renew', { method: 'POST' }]]);
    await expect(page.__kezekRenewal).resolves.toBeUndefined();
    expect(EARLY_RENEWAL_SCRIPT).not.toContain('</');
});

test('the auth listener, and the Supabase client with it, starts after the answer, or it would renew the same session a second time', async () => {
    let arrive: (value: unknown) => void = () => undefined;
    global.fetch = jest.fn(() => new Promise((resolve) => { arrive = resolve; })) as unknown as typeof fetch;
    runScript();
    onAuthChange(jest.fn());
    await settle();
    expect(mockSubscribe).not.toHaveBeenCalled();
    arrive({ ok: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await settle();
    expect(mockSubscribe).toHaveBeenCalledTimes(1);
});

test('nothing was asked for: nothing is waited for; an answer that never comes holds the client up for five seconds', async () => {
    await expect(earlyRenewalDone()).resolves.toBeUndefined();
    jest.useFakeTimers();
    page.__kezekRenewal = new Promise(() => undefined);
    const done = jest.fn();
    void earlyRenewalDone().then(done);
    await jest.advanceTimersByTimeAsync(4_900);
    expect(done).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(200);
    expect(done).toHaveBeenCalled();
});
