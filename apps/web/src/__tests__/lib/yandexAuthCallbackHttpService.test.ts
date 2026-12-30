jest.mock('@/lib/yandexAuthCallbackRouteService', () => ({
    runYandexAuthCallbackRoute: jest.fn(),
}));
jest.mock('next/headers', () => ({ cookies: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock('@/lib/yandexOAuthState', () => ({ consumeYandexOAuthState: jest.fn() }));
jest.mock('@/lib/yandexOAuthConfig', () => ({ getYandexPublicOrigin: () => 'https://example.invalid' }));
jest.mock('@/lib/verifiedIdentitySession', () => ({ signInBrowser: jest.fn() }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn() }));

import { NextResponse } from 'next/server';

import { viewerAnswer } from '@/__tests__/helpers/viewerAnswer';
import { signInBrowser } from '@/lib/verifiedIdentitySession';
import { runYandexAuthCallbackRoute } from '@/lib/yandexAuthCallbackRouteService';
import { cookies } from 'next/headers';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { consumeYandexOAuthState } from '@/lib/yandexOAuthState';
import { runYandexAuthCallbackHttp } from '@/lib/yandexAuthCallbackHttpService';

describe('yandexAuthCallbackHttpService', () => {
    const state = 'a'.repeat(64);
    const rpc = jest.fn();
    const cookieValues = new Map<string, string>();
    const request = (query = `state=${state}&code=code`) => new Request(`https://example.invalid/api/auth/yandex/callback?${query}`);
    beforeEach(() => {
        jest.resetAllMocks();
        cookieValues.clear();
        cookieValues.set('kezek_yandex_sign_in_state', state);
        jest.mocked(cookies).mockResolvedValue({ get: (name: string) => ({ value: cookieValues.get(name) }) } as never);
        jest.mocked(consumeYandexOAuthState).mockResolvedValue({ returnPath: '/cabinet' });
        jest.mocked(runYandexAuthCallbackRoute).mockResolvedValue({ ok: true, signedInUserId: 'user-1' });
        rpc.mockResolvedValue({ data: viewerAnswer('user-1', { staff_card: true }), error: null });
        jest.mocked(signInBrowser).mockResolvedValue({
            supabase: { rpc } as never,
            keepSession: (response: NextResponse) => { response.cookies.set('sb-session', 'mine'); return response; },
        });
    });

    test('consumes the browser-bound state before exchange and trusts only the saved return path', async () => {
        const response = await runYandexAuthCallbackHttp(request(`state=${state}&code=code&redirect=https://attacker.invalid`));
        expect(consumeYandexOAuthState).toHaveBeenCalledWith(state, 'sign_in', null);
        expect(jest.mocked(consumeYandexOAuthState).mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(runYandexAuthCallbackRoute).mock.invocationCallOrder[0]);
        expect(jest.mocked(signInBrowser).mock.calls).toEqual([['user-1']]);
        expect(response.status).toBe(307);
        expect(response.headers.get('location')).toBe('https://example.invalid/cabinet');
        expect(response.cookies.get('sb-session')?.value).toBe('mine');
        expect(response.cookies.get('kezek_yandex_sign_in_state')?.value).toBe('');
        expect(rpc).not.toHaveBeenCalled();
    });

    test('who came from nowhere in particular goes straight to their cabinet, and no token is in the address (W-008)', async () => {
        jest.mocked(consumeYandexOAuthState).mockResolvedValue({ returnPath: '/' });
        const response = await runYandexAuthCallbackHttp(request());
        expect(response.headers.get('location')).toBe('https://example.invalid/staff');
        expect(response.cookies.get('sb-session')?.value).toBe('mine');
        expect(rpc.mock.calls).toEqual([['viewer_account']]);
    });

    test('a session that could not be opened is a refusal, and nothing of it is in the answer', async () => {
        jest.mocked(signInBrowser).mockRejectedValue(new Error('Sign-in session unavailable'));
        const response = await runYandexAuthCallbackHttp(request());
        expect(response.headers.get('location')).toBe('https://example.invalid/auth/sign-in?error=yandex_unavailable');
        expect(response.cookies.get('sb-session')).toBeUndefined();
    });

    test.each(['code=code', `code=code&state=${'b'.repeat(64)}`, 'code=code&state=malformed'])('rejects missing/foreign/malformed state without exchange: %s', async query => {
        const response = await runYandexAuthCallbackHttp(request(query));
        expect(response.headers.get('location')).toContain('error=yandex_state');
        expect(consumeYandexOAuthState).not.toHaveBeenCalled();
        expect(runYandexAuthCallbackRoute).not.toHaveBeenCalled();
    });

    test('rejects an expired or already consumed state even when the browser cookie matches', async () => {
        jest.mocked(consumeYandexOAuthState).mockResolvedValue(null);
        const response = await runYandexAuthCallbackHttp(request());
        expect(response.headers.get('location')).toContain('error=yandex_state');
        expect(runYandexAuthCallbackRoute).not.toHaveBeenCalled();
    });

    test('binds a link attempt to the currently authenticated user', async () => {
        cookieValues.set('kezek_yandex_link_state', state);
        jest.mocked(createSupabaseServerClient).mockResolvedValue({ auth: { getUser: jest.fn().mockResolvedValue({ data: { user: { id: 'caller' } }, error: null }) } } as never);
        await runYandexAuthCallbackHttp(request());
        expect(consumeYandexOAuthState).toHaveBeenCalledWith(state, 'link', 'caller');
        expect(runYandexAuthCallbackRoute).toHaveBeenCalledWith(expect.objectContaining({ linkUserId: 'caller' }));
    });

    test('does not link without a verified session', async () => {
        cookieValues.set('kezek_yandex_link_state', state);
        jest.mocked(createSupabaseServerClient).mockResolvedValue({ auth: { getUser: jest.fn().mockResolvedValue({ data: { user: null }, error: null }) } } as never);
        const response = await runYandexAuthCallbackHttp(request());
        expect(response.headers.get('location')).toContain('error=session_required');
        expect(consumeYandexOAuthState).not.toHaveBeenCalled();
        expect(runYandexAuthCallbackRoute).not.toHaveBeenCalled();
    });

    test('does not exchange when state storage is unavailable', async () => {
        jest.mocked(consumeYandexOAuthState).mockRejectedValue(new Error('storage failed'));
        const response = await runYandexAuthCallbackHttp(request());
        expect(response.headers.get('location')).toContain('error=yandex_unavailable');
        expect(runYandexAuthCallbackRoute).not.toHaveBeenCalled();
    });

    describe('an attempt the app began (audit U3)', () => {
        const challenge = 'c'.repeat(64);
        beforeEach(() => jest.mocked(consumeYandexOAuthState).mockResolvedValue({ returnPath: `/auth/app-return?challenge=${challenge}` }));

        test('passes the stored challenge on and opens the app with the one-time code', async () => {
            jest.mocked(runYandexAuthCallbackRoute).mockResolvedValue({ ok: true, redirectUrl: 'kezek://auth/yandex?code=grant' });
            const response = await runYandexAuthCallbackHttp(request(`state=${state}&code=code&challenge=${'d'.repeat(64)}`));
            expect(jest.mocked(runYandexAuthCallbackRoute).mock.calls[0][0].appCodeChallenge).toBe(challenge);
            expect(response.headers.get('location')).toBe('kezek://auth/yandex?code=grant');
        });

        test.each([
            ['https://example.invalid/auth/sign-in?error=access_denied', 'access_denied'],
            ['https://example.invalid/auth/sign-in?error=%D0%9E%D1%88%D0%B8%D0%B1%D0%BA%D0%B0', 'yandex_failed'],
        ])('a refusal goes back to the app as a code: %s', async (redirectUrl, code) => {
            jest.mocked(runYandexAuthCallbackRoute).mockResolvedValue({ ok: false, redirectUrl });
            const response = await runYandexAuthCallbackHttp(request());
            expect(response.headers.get('location')).toBe(`kezek://auth/yandex?error=${code}`);
        });

        test.each([
            ['an address of the site', { redirectUrl: 'https://example.invalid/cabinet/profile?linked=yandex' }],
            ['a session', { signedInUserId: 'user-1' }],
        ])('%s is never handed to the app', async (_name, outcome) => {
            jest.mocked(runYandexAuthCallbackRoute).mockResolvedValue({ ok: true, ...outcome });
            const response = await runYandexAuthCallbackHttp(request());
            expect(response.headers.get('location')).toBe('kezek://auth/yandex?error=yandex_failed');
            expect(signInBrowser).not.toHaveBeenCalled();
        });

        test('an unexpected failure is told to the app', async () => {
            jest.mocked(runYandexAuthCallbackRoute).mockRejectedValue(new Error('down'));
            const response = await runYandexAuthCallbackHttp(request());
            expect(response.headers.get('location')).toBe('kezek://auth/yandex?error=yandex_unavailable');
        });

        test('linking an identity never becomes a sign-in of the app', async () => {
            cookieValues.set('kezek_yandex_link_state', state);
            jest.mocked(createSupabaseServerClient).mockResolvedValue({ auth: { getUser: jest.fn().mockResolvedValue({ data: { user: { id: 'caller' } }, error: null }) } } as never);
            await runYandexAuthCallbackHttp(request());
            expect(jest.mocked(runYandexAuthCallbackRoute).mock.calls[0][0].appCodeChallenge).toBeUndefined();
        });
    });

    test('a second callback cannot reuse a consumed attempt', async () => {
        jest.mocked(consumeYandexOAuthState).mockResolvedValueOnce({ returnPath: '/' }).mockResolvedValueOnce(null);
        await runYandexAuthCallbackHttp(request());
        const replay = await runYandexAuthCallbackHttp(request());
        expect(replay.headers.get('location')).toContain('error=yandex_state');
        expect(runYandexAuthCallbackRoute).toHaveBeenCalledTimes(1);
    });
});
