/** Back from Google (W-008): the server opens the session, says where the person goes, and nobody waits for a page in between. */
import { NextResponse } from 'next/server';

import { viewerAnswer } from '@/__tests__/helpers/viewerAnswer';
import { GET } from '@/app/auth/callback/google/route';
import { readCurrentBusiness, saveCurrentBusiness } from '@/lib/currentBusinessService';
import { createSignInClient } from '@/lib/signInClient';
import { syncNotificationEmailsFromUser } from '@/lib/userNotificationEmailService';

const mockLater: Array<() => unknown> = [];
jest.mock('next/server', () => ({
    ...jest.requireActual('next/server'),
    after: (work: () => unknown) => { mockLater.push(work); },
}));
jest.mock('@/lib/signInClient', () => ({ createSignInClient: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAdminClient: () => 'admin' }));
jest.mock('@/lib/currentBusinessService', () => ({ readCurrentBusiness: jest.fn(), saveCurrentBusiness: jest.fn() }));
jest.mock('@/lib/userNotificationEmailService', () => ({ syncNotificationEmailsFromUser: jest.fn() }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn() }));

const ME = '11111111-1111-4111-8111-111111111111';
const user = { id: ME, email: 'me@example.test', email_confirmed_at: '2026-01-01', identities: [] };
const supabase = { auth: { exchangeCodeForSession: jest.fn() }, rpc: jest.fn() };
const env = process.env;

/** What the browser gets. The cookie stands for the session: it is on the answer only when the route has given it. */
async function backFromGoogle(address: string) {
    const answer = await GET(new Request(`https://kelchi.kg/auth/callback/google${address}`));
    const to = new URL(answer.headers.get('location')!);
    return { status: answer.status, host: to.origin, to: `${to.pathname}${to.search}`, session: answer.headers.get('set-cookie') };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockLater.length = 0;
    process.env = { ...env, NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon' };
    supabase.auth.exchangeCodeForSession.mockResolvedValue({ data: { user, session: {} }, error: null });
    supabase.rpc.mockResolvedValue({ data: viewerAnswer(ME, {}), error: null });
    jest.mocked(createSignInClient).mockResolvedValue({
        supabase: supabase as never,
        keepSession: (response: NextResponse) => { response.cookies.set('sb-session', 'mine'); return response; },
    });
});
afterAll(() => { process.env = env; });

test.each<[string, Record<string, unknown>, string]>([
    ['a client', {}, '/'],
    ['a master', { staff_card: true }, '/staff'],
    ['an administrator', { administrator: true }, '/administrator'],
    ['the platform admin', { super_admin: true }, '/admin'],
])('%s goes straight to their place, with the session in the same answer', async (_who, account, place) => {
    supabase.rpc.mockResolvedValue({ data: viewerAnswer(ME, account), error: null });
    await expect(backFromGoogle('?code=c1&next=%2F')).resolves.toEqual({ status: 307, host: 'https://kelchi.kg', to: place, session: expect.stringContaining('sb-session=mine') });
    expect(supabase.auth.exchangeCodeForSession.mock.calls).toEqual([['c1']]);
    expect(supabase.rpc.mock.calls).toEqual([['viewer_account']]);
    expect(readCurrentBusiness).not.toHaveBeenCalled();
});

test('the page the person came from is opened, and the database is asked nothing about them', async () => {
    const { to, session } = await backFromGoogle(`?code=c1&next=${encodeURIComponent('/b/e2e-salon/booking?step=5&day=2027-01-05')}`);
    expect(to).toBe('/b/e2e-salon/booking?step=5&day=2027-01-05');
    expect(session).toContain('sb-session=mine');
    expect(supabase.rpc).not.toHaveBeenCalled();
});

test.each(['https://evil.example/', '//evil.example/', '/.//evil.example'])('a foreign address is no destination: %s', async (next) => {
    await expect(backFromGoogle(`?code=c1&next=${encodeURIComponent(next)}`)).resolves.toMatchObject({ host: 'https://kelchi.kg', to: '/' });
});

test('an owner: their only business is chosen before the cabinet opens, several are asked about', async () => {
    supabase.rpc.mockResolvedValue({ data: viewerAnswer(ME, { owner: true }), error: null });
    let saved = false;
    jest.mocked(saveCurrentBusiness).mockImplementation(async () => { await new Promise((done) => { setTimeout(done, 20); }); saved = true; return { ok: true }; });
    jest.mocked(readCurrentBusiness).mockResolvedValue({ ok: true, data: { currentBizId: 'biz-old', businesses: [{ id: 'biz-1' }] } } as never);
    await expect(backFromGoogle('?code=c1')).resolves.toMatchObject({ to: '/dashboard' });
    expect(saved).toBe(true);
    expect(jest.mocked(saveCurrentBusiness).mock.calls).toEqual([['admin', ME, 'biz-1']]);

    jest.mocked(readCurrentBusiness).mockResolvedValue({ ok: true, data: { currentBizId: null, businesses: [{ id: 'biz-1' }, { id: 'biz-2' }] } } as never);
    await expect(backFromGoogle('?code=c1')).resolves.toMatchObject({ to: '/select-business' });
    expect(saveCurrentBusiness).toHaveBeenCalledTimes(1);
});

test('a base that is down lets the person in all the same', async () => {
    supabase.rpc.mockResolvedValue({ data: null, error: { message: 'down' } });
    await expect(backFromGoogle('?code=c1')).resolves.toMatchObject({ to: '/', session: expect.stringContaining('sb-session') });

    supabase.rpc.mockResolvedValue({ data: viewerAnswer(ME, { owner: true }), error: null });
    jest.mocked(readCurrentBusiness).mockResolvedValue({ ok: false, error: 'internal', message: 'down', status: 500 });
    await expect(backFromGoogle('?code=c1')).resolves.toMatchObject({ to: '/dashboard', session: expect.stringContaining('sb-session') });

    jest.mocked(readCurrentBusiness).mockResolvedValue({ ok: true, data: { currentBizId: null, businesses: [{ id: 'biz-1' }] } } as never);
    jest.mocked(saveCurrentBusiness).mockResolvedValue({ ok: false, error: 'internal', message: 'down', status: 500 });
    await expect(backFromGoogle('?code=c1')).resolves.toMatchObject({ to: '/dashboard', session: expect.stringContaining('sb-session') });
});

test.each([
    ['no code', '?error=access_denied', 'no_code', null],
    ['a code that Supabase does not take', '?code=c1', 'oauth_exchange_failed', { message: 'expired' }],
])('%s: back to the sign-in with the reason and without a session', async (_name, address, reason, error) => {
    supabase.auth.exchangeCodeForSession.mockResolvedValue({ data: { user: null, session: null }, error });
    await expect(backFromGoogle(address)).resolves.toEqual({ status: 307, host: 'https://kelchi.kg', to: `/auth/sign-in?error=${reason}`, session: null });
    expect(supabase.rpc).not.toHaveBeenCalled();
});

test('a site without its settings says so', async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    await expect(backFromGoogle('?code=c1')).resolves.toMatchObject({ to: '/auth/sign-in?error=oauth_config_error' });
    expect(createSignInClient).not.toHaveBeenCalled();
});

describe('the addresses for the letters', () => {
    test('nobody waits for them: they are written after the answer, and a failure stops nothing', async () => {
        jest.mocked(syncNotificationEmailsFromUser).mockRejectedValue(new Error('down'));
        await expect(backFromGoogle('?code=c1')).resolves.toMatchObject({ to: '/' });
        expect(syncNotificationEmailsFromUser).not.toHaveBeenCalled();
        expect(mockLater).toHaveLength(1);
        await expect(mockLater[0]()).resolves.toBeUndefined();
        expect(jest.mocked(syncNotificationEmailsFromUser).mock.calls).toEqual([['admin', user]]);
    });

    test('who has just linked Google finds the address in «Профиль»', async () => {
        jest.mocked(syncNotificationEmailsFromUser).mockResolvedValue(undefined);
        await expect(backFromGoogle(`?code=c1&next=${encodeURIComponent('/cabinet/profile?linked=google')}`)).resolves.toMatchObject({ to: '/cabinet/profile?linked=google' });
        expect(syncNotificationEmailsFromUser).toHaveBeenCalledTimes(1);
        expect(mockLater).toHaveLength(0);
    });
});
