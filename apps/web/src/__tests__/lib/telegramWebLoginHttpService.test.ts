import { NextRequest } from 'next/server';
import { runTelegramWebLoginHttp, WEB_LOGIN_COOKIE } from '@/lib/telegramWebLoginHttpService';
import { createWebLogin, readWebLogin, transitionWebLogin } from '@/lib/telegramWebLoginService';
import { createAccountForNewTelegram } from '@/lib/telegramLoginService';
import { signInBrowser } from '@/lib/verifiedIdentitySession';
import { viewerAnswer } from '@/__tests__/helpers/viewerAnswer';
const mockGetUser = jest.fn();
const rpc = jest.fn();
const mockLimits: Record<string, unknown>[] = [];
jest.mock('@/lib/rateLimit', () => ({
    routeRateLimit: (keyPrefix: string, c: object) => ({ ...c, keyPrefix }),
    withRateLimit: (_: unknown, limit: Record<string, unknown>, fn: () => unknown) => { mockLimits.push(limit); return fn(); },
}));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseServerClient: () => ({ auth: { getUser: mockGetUser } }) }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: () => ({}) }));
jest.mock('@/lib/verifiedIdentitySession', () => ({ signInBrowser: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn() }));
jest.mock('@/lib/telegramLoginService', () => ({ createAccountForNewTelegram: jest.fn() }));
jest.mock('@/lib/telegramWebLoginService', () => ({
    WEB_LOGIN_TOKEN: /^[A-Za-z0-9_-]{32}$/, webLoginSecret: () => 's'.repeat(32),
    createWebLogin: jest.fn(), readWebLogin: jest.fn(), transitionWebLogin: jest.fn(),
}));
describe('browser-bound Telegram login API', () => {
    const original = process.env;
    const token = 't'.repeat(32);
    function request(action: string, cookie = true, origin = 'https://test.trycloudflare.com', extra = {}) {
        return new NextRequest('https://localhost:3000/api/auth/telegram/web-login', { method: 'POST', headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie: `${WEB_LOGIN_COOKIE}=${'s'.repeat(32)}` } : {}) }, body: JSON.stringify({ action, token, ...extra }) });
    }
    beforeEach(() => {
        jest.resetAllMocks();
        process.env = { ...original, NODE_ENV: 'test', NEXT_PUBLIC_TELEGRAM_BOT_LOGIN_ENABLED: 'true', NEXT_PUBLIC_TELEGRAM_BOT_USERNAME: 'test_bot', TELEGRAM_WEBHOOK_SECRET: 'test', LOCAL_AUTH_PUBLIC_ORIGIN: 'https://test.trycloudflare.com' };
        mockGetUser.mockResolvedValue({ data: { user: null } });
        (createWebLogin as jest.Mock).mockResolvedValue({ token, botDeepLink: `https://t.me/test_bot?start=kw1_${token}` });
        (transitionWebLogin as jest.Mock).mockResolvedValue({ user_id: 'user1', status: 'consumed' });
        rpc.mockResolvedValue({ data: viewerAnswer('user1', { owner: false, staff_card: true }), error: null });
        jest.mocked(signInBrowser).mockResolvedValue({
            supabase: { rpc } as never,
            keepSession: (response) => { response.cookies.set('sb-session', 'private-session'); return response; },
        });
    });
    afterEach(() => { process.env = original; });
    test('fails closed when disabled', async () => {
        process.env.NEXT_PUBLIC_TELEGRAM_BOT_LOGIN_ENABLED = 'false';
        expect((await runTelegramWebLoginHttp(request('create'))).status).toBe(503);
        expect(createWebLogin).not.toHaveBeenCalled();
    });
    test('blocks cross-origin creation and status without the browser cookie', async () => {
        expect((await runTelegramWebLoginHttp(request('create', false, 'https://evil.test'))).status).toBe(403);
        expect((await runTelegramWebLoginHttp(request('status', false))).status).toBe(401);
        expect(readWebLogin).not.toHaveBeenCalled();
    });
    test('several people behind one address do not stop each other: a new attempt per address, the rest per browser', async () => {
        mockLimits.length = 0;
        const browser = 's'.repeat(32);
        await runTelegramWebLoginHttp(request('create', false));
        await runTelegramWebLoginHttp(request('status'));
        await runTelegramWebLoginHttp(request('finish', true, undefined, { telegramId: 123 }));
        expect(mockLimits).toEqual([
            { keyPrefix: 'telegram-web-login/create', maxRequests: 20, windowMs: 900_000 },
            { keyPrefix: 'telegram-web-login/status', maxRequests: 40, windowMs: 60_000, credential: browser, inMemory: true },
            { keyPrefix: 'telegram-web-login/finish', maxRequests: 10, windowMs: 60_000, credential: browser, inMemory: false },
        ]);
    });
    test('creation sets a private browser secret, not included in the bot link or JSON', async () => {
        const res = await runTelegramWebLoginHttp(request('create', false));
        expect(res.status).toBe(200);
        const cookie = res.headers.get('set-cookie');
        expect(cookie).toContain('HttpOnly'); expect(cookie).toContain('Secure'); expect(cookie?.toLowerCase()).toContain('samesite=strict');
        expect(await res.text()).not.toContain('s'.repeat(32));
    });
    test('does not silently switch an already signed-in account', async () => {
        mockGetUser.mockResolvedValue({ data: { user: { id: 'existing' } } });
        expect((await runTelegramWebLoginHttp(request('finish', true, undefined, { telegramId: 123 }))).status).toBe(409);
        expect(transitionWebLogin).not.toHaveBeenCalled();
    });
    test('never issues a session for an unlinked, unapproved or replayed request', async () => {
        for (const error of ['not_linked', 'not_approved', 'closed']) {
            (transitionWebLogin as jest.Mock).mockResolvedValue({ error });
            expect((await runTelegramWebLoginHttp(request('finish', true, undefined, { telegramId: 123 }))).status).toBe(409);
        }
        expect(signInBrowser).not.toHaveBeenCalled();
    });
    test('a Telegram new to Kelchi gets an account and is signed in', async () => {
        (transitionWebLogin as jest.Mock).mockResolvedValueOnce({ error: 'not_linked' }).mockResolvedValueOnce({ user_id: 'user1', status: 'consumed' });
        (readWebLogin as jest.Mock).mockResolvedValue({ status: 'approved', account: { id: 123, name: 'Aibek' } });
        (createAccountForNewTelegram as jest.Mock).mockResolvedValue(true);
        const res = await runTelegramWebLoginHttp(request('finish', true, undefined, { telegramId: 123, createAccount: true }));
        expect(res.status).toBe(200);
        expect(createAccountForNewTelegram).toHaveBeenCalledWith(expect.anything(), 123, 'Aibek');
        expect(transitionWebLogin).toHaveBeenCalledTimes(2);
    });
    test('asks before it makes an account: the person may have one under another way to sign in (W-026)', async () => {
        (transitionWebLogin as jest.Mock).mockResolvedValue({ error: 'not_linked' });
        (readWebLogin as jest.Mock).mockResolvedValue({ status: 'approved', account: { id: 123, name: 'Aibek' } });
        for (const extra of [{}, { createAccount: 'true' }]) {
            const res = await runTelegramWebLoginHttp(request('finish', true, undefined, { telegramId: 123, ...extra }));
            expect(res.status).toBe(200);
            expect(await res.json()).toMatchObject({ ok: true, data: { status: 'new_account' } });
        }
        expect(createAccountForNewTelegram).not.toHaveBeenCalled();
        expect(signInBrowser).not.toHaveBeenCalled();
    });
    test('creates no account for another Telegram, an unapproved attempt or a taken id', async () => {
        const cases: [object | null, boolean][] = [
            [{ status: 'approved', account: { id: 999, name: 'X' } }, true],
            [{ status: 'pending', account: null }, true],
            [{ status: 'approved', account: { id: 123, name: 'X' } }, false],
        ];
        for (const [attempt, created] of cases) {
            (transitionWebLogin as jest.Mock).mockResolvedValue({ error: 'not_linked' });
            (readWebLogin as jest.Mock).mockResolvedValue(attempt);
            (createAccountForNewTelegram as jest.Mock).mockResolvedValue(created);
            expect((await runTelegramWebLoginHttp(request('finish', true, undefined, { telegramId: 123, createAccount: true }))).status).toBe(409);
        }
        expect(createAccountForNewTelegram).toHaveBeenCalledTimes(1);
        expect(signInBrowser).not.toHaveBeenCalled();
    });
    test('mints server-side session for exactly the consumed profile, no tokens in JSON', async () => {
        const res = await runTelegramWebLoginHttp(request('finish', true, undefined, { telegramId: 123 }));
        expect(res.status).toBe(200);
        expect(jest.mocked(signInBrowser).mock.calls).toEqual([['user1']]);
        const cookies = res.headers.getSetCookie().join('\n');
        expect(cookies).toContain('sb-session=private-session');
        // The attempt is over: its secret leaves the browser with the same answer.
        expect(cookies).toMatch(new RegExp(`${WEB_LOGIN_COOKIE}=;.*Max-Age=0`));
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(await res.json()).toEqual({ ok: true, data: { status: 'signed_in', redirect: '/staff' } });
    });
    test.each<[string, unknown, string, number]>([
        ['the page they came from', '/b/e2e-salon/booking?step=5', '/b/e2e-salon/booking?step=5', 0],
        ['no page: their cabinet', '/', '/staff', 1],
        ['a page of the site before this change, which names none', undefined, '/staff', 1],
        ['a foreign address', 'https://evil.example/', '/staff', 1],
        ['not an address at all', { evil: 1 }, '/staff', 1],
    ])('says where the person goes: %s (B-117)', async (_name, redirect, place, questions) => {
        const res = await runTelegramWebLoginHttp(request('finish', true, undefined, { telegramId: 123, redirect }));
        expect((await res.json()).data.redirect).toBe(place);
        expect(rpc).toHaveBeenCalledTimes(questions);
    });
    test('a session that could not be opened is not a sign-in', async () => {
        jest.mocked(signInBrowser).mockRejectedValue(new Error('Sign-in session unavailable'));
        const res = await runTelegramWebLoginHttp(request('finish', true, undefined, { telegramId: 123 }));
        expect(res.status).toBe(503);
        expect(res.headers.getSetCookie()).toEqual([]);
    });
});
