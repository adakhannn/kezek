/** @jest-environment jsdom */
/** What is asked after a sign-in before the person goes on: one question about a client, two about an owner, and who they are is known (W-006). */
import { act, render, renderHook, waitFor } from '@testing-library/react';
import type { AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';

import { viewerAnswer } from '@/__tests__/helpers/viewerAnswer';
import AuthCallback from '@/app/auth/callback/page';
import { useSignInRedirectDecision } from '@/app/auth/sign-in/useSignInRedirectDecision';
import { supabase } from '@/lib/supabaseClient';

let mockAddress = new URLSearchParams();
const mockRouter = { replace: jest.fn(), refresh: jest.fn() };
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter, useSearchParams: () => mockAddress }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ t: (key: string) => key }) }));
jest.mock('@/app/_components/FullScreenStatus', () => ({ FullScreenStatus: () => null }));
jest.mock('@/lib/supabaseClient', () => ({
    supabase: { auth: { exchangeCodeForSession: jest.fn(), getSession: jest.fn(), getUser: jest.fn(), setSession: jest.fn() }, rpc: jest.fn() },
}));
jest.mock('@/lib/log', () => ({ logDebug: jest.fn(), logError: jest.fn(), logWarn: jest.fn() }));

const ME = '11111111-1111-4111-8111-111111111111';
const businesses = jest.fn();

async function signIn(answer: Record<string, unknown> | null, error: unknown = null) {
    jest.mocked(supabase.rpc).mockResolvedValue({ data: answer && viewerAnswer(ME, answer), error } as never);
    const { result } = renderHook(() => useSignInRedirectDecision({ router: mockRouter as unknown as AppRouterInstance }));
    await act(async () => result.current.decideAndGo('/', ME));
    expect(jest.mocked(supabase.rpc).mock.calls).toEqual([['viewer_account']]);
    return mockRouter.replace.mock.calls.flat();
}

beforeEach(() => {
    jest.clearAllMocks();
    globalThis.fetch = businesses as never;
    businesses.mockResolvedValue({ ok: true, json: async () => ({ ok: true, data: { currentBizId: null, businesses: [{ id: 'biz-1' }] } }) });
});

test('a client: one question, then the home page', async () => {
    await expect(signIn({})).resolves.toEqual(['/']);
    expect(businesses).not.toHaveBeenCalled();
});

test('a master: one question', async () => {
    await expect(signIn({ staff_card: true })).resolves.toEqual(['/staff']);
    expect(businesses).not.toHaveBeenCalled();
});

test('an owner: which businesses, and the only one becomes the chosen one', async () => {
    await expect(signIn({ owner: true })).resolves.toEqual(['/dashboard']);
    expect(businesses.mock.calls.map(([path, init]) => [path, init.method, init.body])).toEqual([
        ['/api/me/current-business', 'GET', undefined],
        ['/api/me/current-business', 'POST', JSON.stringify({ bizId: 'biz-1' })],
    ]);
});

test('an owner whose businesses the site could not name opens the cabinet all the same', async () => {
    businesses.mockResolvedValue({ ok: false });
    await expect(signIn({ owner: true })).resolves.toEqual(['/dashboard']);
    expect(businesses).toHaveBeenCalledTimes(1);
});

test('a database that is down lets the person in, to the home page', async () => {
    await expect(signIn(null, new Error('down'))).resolves.toEqual(['/']);
    expect(businesses).not.toHaveBeenCalled();
});

describe('«Авторизация…» after Google', () => {
    const location = Object.getOwnPropertyDescriptor(window, 'location')!;
    const replace = jest.fn();
    beforeEach(() => {
        Object.defineProperty(window, 'location', { configurable: true, value: { href: 'https://kelchi.kg/auth/callback', hash: '', replace } });
        jest.mocked(supabase.auth.getSession).mockResolvedValue({ data: { session: { user: { id: ME } } }, error: null } as never);
        jest.mocked(supabase.rpc).mockResolvedValue({ data: viewerAnswer(ME, { staff_card: true }), error: null } as never);
    });
    afterAll(() => Object.defineProperty(window, 'location', location));

    test.each<[string, string, number]>([
        ['a master who pressed «Войти» goes to their work after one question', '/', 1],
        ['who came from the page of a place goes back to it, and nothing is asked', '/b/e2e-salon/booking?step=5', 0],
    ])('%s', async (_name, next, questions) => {
        mockAddress = new URLSearchParams({ next });
        render(<AuthCallback />);
        await waitFor(() => expect(replace).toHaveBeenCalled());
        expect(replace.mock.calls).toEqual([[next === '/' ? '/staff' : next]]);
        expect(supabase.rpc).toHaveBeenCalledTimes(questions);
    });

    // A provider that answers with a code, and a link from a letter, which brings the tokens after «#».
    test.each([
        ['a code', { code: 'c1' }, ''],
        ['the tokens of a letter', {}, '#access_token=a1&refresh_token=r1'],
    ])('the session may come with %s: the same one question about who has signed in', async (_name, address, hash) => {
        mockAddress = new URLSearchParams({ next: '/', ...address });
        window.location.hash = hash;
        const signedIn = { data: { session: { user: { id: ME } }, user: { id: ME } }, error: null } as never;
        jest.mocked(supabase.auth.exchangeCodeForSession).mockResolvedValue(signedIn);
        jest.mocked(supabase.auth.setSession).mockResolvedValue(signedIn);
        jest.mocked(supabase.auth.getUser).mockResolvedValue(signedIn);
        render(<AuthCallback />);
        await waitFor(() => expect(replace).toHaveBeenCalled());
        expect(replace.mock.calls).toEqual([['/staff']]);
        expect(jest.mocked(supabase.rpc).mock.calls).toEqual([['viewer_account']]);
        expect(supabase.auth.getSession).not.toHaveBeenCalled();
    });
});
