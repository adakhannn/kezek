/** @jest-environment jsdom */
/** «Авторизация…»: a link of the admin panel or a confirmed e-mail opens the session in the browser, and the server writes it before the page is left (B-118). */
import { act, render } from '@testing-library/react';

import AuthCallbackPage from '@/app/auth/callback/page';
import { supabase } from '@/lib/supabaseClient';

import { viewerAnswer } from '../helpers/viewerAnswer';

let mockAddress = new URLSearchParams();
jest.mock('next/navigation', () => ({ useRouter: () => ({}), useSearchParams: () => mockAddress }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ t: (key: string) => key, locale: 'ru' }) }));
jest.mock('@/lib/supabaseClient', () => ({ supabase: { auth: { setSession: jest.fn(), getUser: jest.fn(), exchangeCodeForSession: jest.fn(), getSession: jest.fn() }, rpc: jest.fn() } }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn(), logDebug: jest.fn() }));

const ME = '11111111-1111-4111-8111-111111111111';
const address = window.location;
let replace: jest.Mock;
let written: () => void;

async function open(search: string, hash = '') {
    mockAddress = new URLSearchParams(search);
    replace = jest.fn();
    Object.defineProperty(window, 'location', { configurable: true, value: { href: 'https://kelchi.test/auth/callback', hash, replace } });
    await act(async () => { render(<AuthCallbackPage />); });
}

beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    global.fetch = jest.fn(() => new Promise((resolve) => { written = () => resolve({ ok: true }); })) as unknown as typeof fetch;
    const session = { user: { id: ME } };
    jest.mocked(supabase.auth.setSession).mockResolvedValue({ data: { session }, error: null } as never);
    jest.mocked(supabase.auth.getUser).mockResolvedValue({ data: { user: session.user }, error: null } as never);
    jest.mocked(supabase.auth.exchangeCodeForSession).mockResolvedValue({ data: { session }, error: null } as never);
    jest.mocked(supabase.auth.getSession).mockResolvedValue({ data: { session }, error: null } as never);
    jest.mocked(supabase.rpc).mockResolvedValue({ data: viewerAnswer(ME, { staff_card: true }), error: null } as never);
});
afterEach(() => {
    jest.useRealTimers();
    Object.defineProperty(window, 'location', { configurable: true, value: address });
});

test.each([
    ['tokens after #', '', '#access_token=a1&refresh_token=r1'],
    ['a code', 'code=c1', ''],
    ['a session that is there already', '', ''],
])('%s: a master goes to their work once the server has written the session', async (_name, search, hash) => {
    await open(search, hash);
    expect(jest.mocked(global.fetch).mock.calls).toEqual([['/api/auth/renew', { method: 'POST' }]]);
    expect(replace).not.toHaveBeenCalled();
    await act(async () => { written(); });
    expect(replace.mock.calls).toEqual([['/staff']]);
});

test('a server that does not answer keeps nobody here', async () => {
    await open('code=c1&next=%2Fb%2Fe2e-salon');
    await act(async () => { jest.advanceTimersByTime(2_000); });
    expect(replace.mock.calls).toEqual([['/b/e2e-salon']]);
});
