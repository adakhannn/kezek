/** @jest-environment jsdom */
/** «Выйти»: whatever the server and Supabase Auth do, the browser forgets the person before the page is left. */
import { act, render } from '@testing-library/react';

import SignOutPage from '@/app/auth/sign-out/page';
import { supabase } from '@/lib/supabaseClient';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ t: (key: string) => key, locale: 'ru' }) }));
jest.mock('@/lib/supabaseClient', () => ({ supabase: { auth: { signOut: jest.fn() } } }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn() }));

const address = window.location;
const never = () => new Promise<never>(() => undefined);
let left: { to: string; cookies: string; kept: string[] }[];

beforeEach(() => {
    jest.useFakeTimers();
    left = [];
    Object.defineProperty(window, 'location', { configurable: true, value: { replace: (to: string) => left.push({ to, cookies: document.cookie, kept: Object.keys(localStorage) }) } });
    for (const cookie of ['sb-test-auth-token.0=x', 'sb-test-auth-token.1=y', 'kezek_guest_visit=v', 'kezek_audience=men']) document.cookie = `${cookie}; path=/`;
    localStorage.setItem('sb-test-auth-token', 'x');
    localStorage.setItem('kezek_locale_chosen', '1');
});
afterEach(() => {
    jest.useRealTimers();
    Object.defineProperty(window, 'location', { configurable: true, value: address });
});

const gone = [{ to: '/', cookies: '', kept: ['kezek_locale_chosen'] }];
const open = async () => { await act(async () => { render(<SignOutPage />); }); };

test('both have answered: the page is left at once', async () => {
    global.fetch = jest.fn(async () => ({ ok: true })) as unknown as typeof fetch;
    jest.mocked(supabase.auth.signOut).mockResolvedValue({ error: null });
    await open();
    expect(jest.mocked(global.fetch).mock.calls.map(([url]) => url)).toEqual(['/api/auth/sign-out']);
    expect(left).toEqual(gone);
    await act(async () => { jest.advanceTimersByTime(5_000); });
    expect(left).toHaveLength(1);
});

test.each<[string, () => Promise<unknown>, () => Promise<unknown>]>([
    ['the server does not answer', never, async () => ({ error: null })],
    ['Supabase Auth does not answer', async () => ({ ok: true }), never],
    ['neither can be reached', async () => { throw new TypeError('Failed to fetch'); }, never],
])('%s: a second and a half later the person is signed out in this browser all the same', async (_name, server, auth) => {
    global.fetch = jest.fn(server) as unknown as typeof fetch;
    jest.mocked(supabase.auth.signOut).mockImplementation(auth as never);
    await open();
    await act(async () => { jest.advanceTimersByTime(1_400); });
    expect(left).toEqual([]);
    await act(async () => { jest.advanceTimersByTime(100); });
    expect(left).toEqual(gone);
});
