/** Who has opened the page (lib/viewer) and what every page knows about them (lib/viewerAccount): one question to the database, asked with «who is this» (W-006). */
import { viewerAnswer } from '@/__tests__/helpers/viewerAnswer';
import { logError, logWarn } from '@/lib/log';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getViewer, isViewerKnown } from '@/lib/viewer';

jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('next/headers', () => ({ headers: async () => new Headers() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn() }));

const [ME, STRANGER] = [1, 2].map((n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`);
const row = (extra: Record<string, unknown> = {}) => viewerAnswer(ME, extra);
const known = {
    superAdmin: false, owner: false, staffCard: false, staffRole: false, administrator: false, fullName: 'Айгуль', telegram: false, audience: null,
};

/** `claimed` is the account that the token of the session names before anybody has checked it; `answers` go to the questions in turn, the last one to the rest. */
function open(answers: unknown[] = [row()], { claimed = ME as string | null, user = { id: ME, email: 'me@example.test' } as Record<string, unknown> | null } = {}) {
    const token = claimed && `h.${Buffer.from(JSON.stringify({ sub: claimed })).toString('base64url')}.s`;
    const rpc = jest.fn(async (_name: string) => {
        const answer = answers[Math.min(rpc.mock.calls.length, answers.length) - 1];
        return answer instanceof Error ? { data: null, error: answer } : { data: answer, error: null };
    });
    const getUser = jest.fn(async (): Promise<unknown> => ({ data: { user }, error: null }));
    jest.mocked(createSupabaseServerClient).mockResolvedValue({ rpc, auth: { getUser, getSession: async () => ({ data: { session: token ? { access_token: token } : null } }) } } as never);
    return { rpc, getUser };
}

beforeEach(() => jest.clearAllMocks());

test('the account is known when the check of the session has come back, and is asked for once', async () => {
    const { rpc, getUser } = open([row({ owner: true })]);
    let checked: () => void = () => {};
    getUser.mockReturnValue(new Promise((resolve) => { checked = () => resolve({ data: { user: { id: ME } }, error: null }); }));
    const viewer = getViewer();
    await new Promise((resolve) => { setImmediate(resolve); });
    expect(rpc.mock.calls).toEqual([['viewer_account']]);
    checked();
    await expect(viewer).resolves.toEqual({ status: 'signed-in', user: { id: ME }, account: { ...known, owner: true } });
    expect(rpc).toHaveBeenCalledTimes(1);
});

test('every field is read from its own column', async () => {
    const columns = { super_admin: 'superAdmin', owner: 'owner', staff_card: 'staffCard', staff_role: 'staffRole', administrator: 'administrator', telegram: 'telegram' };
    for (const [column, field] of Object.entries(columns)) {
        open([row({ [column]: true })]);
        await expect(getViewer()).resolves.toMatchObject({ account: { ...known, [field]: true } });
    }
    open([row({ full_name: '  Aida ', audience: 'all' })]);
    await expect(getViewer()).resolves.toMatchObject({ account: { ...known, fullName: 'Aida', audience: 'all' } });
    open([row({ full_name: ' ', audience: 'kids' })]);
    await expect(getViewer()).resolves.toMatchObject({ account: { ...known, fullName: null, audience: null } });
});

test('what was read for another account is thrown away and asked for again', async () => {
    const { rpc } = open([row({ user_id: STRANGER, super_admin: true }), row()], { claimed: STRANGER });
    await expect(getViewer()).resolves.toMatchObject({ user: { id: ME }, account: known });
    expect(rpc).toHaveBeenCalledTimes(2);
});

test.each([
    ['a database that is down', new Error('down')],
    ['an answer about somebody else', row({ user_id: STRANGER, owner: true })],
    ['no answer: the access has been taken away', null],
    ...['super_admin', 'owner', 'staff_card', 'staff_role', 'administrator', 'telegram'].map((column) => [`a database that says nothing of ${column}`, row({ [column]: undefined })] as const),
])('%s: the account is unknown, which is not «no roles», the alarm is raised, and nobody waits for it twice', async (_name, answer) => {
    const { rpc } = open([answer]);
    await expect(getViewer()).resolves.toEqual({ status: 'signed-in', user: { id: ME, email: 'me@example.test' }, account: null });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(logWarn).toHaveBeenCalledWith('Viewer', 'The account of the signed-in person could not be read', expect.any(Error));
    expect(jest.mocked(logError).mock.calls).toEqual([['Viewer', 'The cabinets of a signed-in person could not be read']]);
});

test('a session that has been ended is refused by the database too, and that is no alarm', async () => {
    const { getUser } = open([new Error('USER_SESSION_REVOKED')], { user: null });
    await expect(getViewer()).resolves.toEqual({ status: 'anonymous' });
    // «Session not found», an account that has been deleted or closed: Supabase Auth has said so, and nobody has to wonder.
    getUser.mockResolvedValueOnce({ data: { user: null }, error: Object.assign(new Error('User is banned'), { name: 'AuthApiError', status: 403, code: 'user_banned' }) });
    await expect(getViewer()).resolves.toEqual({ status: 'anonymous' });
    expect(logError).not.toHaveBeenCalled();
});

test('a guest: the database is asked for nothing', async () => {
    const { rpc } = open([], { claimed: null, user: null });
    await expect(getViewer()).resolves.toEqual({ status: 'anonymous' });
    expect(rpc).not.toHaveBeenCalled();
    expect(logWarn).not.toHaveBeenCalled();
});

test('a session that could not be checked shows nothing of what was read ahead', async () => {
    const { getUser } = open([row({ owner: true })]);
    const busy = Object.assign(new Error('busy'), { status: 429 });
    getUser.mockResolvedValueOnce({ data: { user: null }, error: busy });
    await expect(getViewer()).resolves.toEqual({ status: 'anonymous', unsure: true });
    getUser.mockRejectedValueOnce(busy);
    await expect(getViewer()).resolves.toEqual({ status: 'anonymous', unsure: true });
    expect(jest.mocked(logWarn).mock.calls).toEqual([['Viewer', 'Supabase user lookup failed', busy], ['Viewer', 'Supabase user lookup failed', busy]]);
});

test('known is who has been told of: neither a failed check nor an unread account is (W-007)', () => {
    const user = { id: ME } as never;
    expect(isViewerKnown({ status: 'signed-in', user, account: known })).toBe(true);
    expect(isViewerKnown({ status: 'anonymous' })).toBe(true);
    expect(isViewerKnown({ status: 'signed-in', user, account: null })).toBe(false);
    expect(isViewerKnown({ status: 'anonymous', unsure: true })).toBe(false);
    expect(isViewerKnown({ status: 'unavailable' })).toBe(false);
});

test('an invalid Supabase configuration is «unavailable»; the signal Next throws for cookies during a prerender is passed on', async () => {
    jest.mocked(createSupabaseServerClient).mockRejectedValueOnce(new Error('bad env'));
    await expect(getViewer()).resolves.toEqual({ status: 'unavailable' });
    expect(logWarn).toHaveBeenCalledTimes(1);

    const signal = Object.assign(new Error('Dynamic server usage'), { digest: 'DYNAMIC_SERVER_USAGE' });
    jest.mocked(createSupabaseServerClient).mockRejectedValueOnce(signal);
    await expect(getViewer()).rejects.toBe(signal);
    expect(logWarn).toHaveBeenCalledTimes(1);
});
