/**
 * GET /api/cron/api-connections (docs/BUGS.md B-105): ten small questions at once and one to the sign-in service keep the connections of
 * Supabase to the database. Nothing is reported when they fail: the next page is slower, that is all.
 */
import { GET } from '@/app/api/cron/api-connections/route';
import { logError, logWarn } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';

jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/log', () => ({ logDebug: jest.fn(), logWarn: jest.fn(), logError: jest.fn() }));

const secret = process.env.CRON_SECRET;
beforeEach(() => {
    jest.clearAllMocks();
    process.env.CRON_SECRET = 'test-secret';
});
afterAll(() => {
    if (secret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = secret;
});

const call = (key = 'test-secret') => GET(new Request('http://localhost/api/cron/api-connections', { headers: { authorization: `Bearer ${key}` } }));

/** A question waits until all ten have been asked: they really go together, not one after another. */
function service(answers: (index: number) => { data: string | null; error: unknown }, account: unknown = { status: 404, code: 'user_not_found' }) {
    let asked = 0;
    let everybodyIsHere = () => {};
    const together = new Promise<void>((resolve) => { everybodyIsHere = resolve; });
    const rpc = jest.fn(async () => {
        const index = asked++;
        if (asked === 10) everybodyIsHere();
        await together;
        return answers(index);
    });
    const getUserById = jest.fn().mockResolvedValue({ data: { user: null }, error: account });
    (getServiceClient as jest.Mock).mockReturnValue({ rpc, auth: { admin: { getUserById } } });
    return { rpc, getUserById };
}

test('without the key of the timers nobody is asked', async () => {
    const { rpc } = service(() => ({ data: 'kept', error: null }));
    expect((await call('another')).status).toBe(401);
    expect(getServiceClient).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
});

test('ten questions go at once; the sign-in service looks for an account that nobody has', async () => {
    const { rpc, getUserById } = service((index) => ({ data: index < 7 ? 'kept' : 'ready', error: null }));
    const response = await call();
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({ kept: 7, opened: 3, failed: 0, signIn: true });
    expect(rpc.mock.calls).toEqual(Array.from({ length: 10 }, () => ['api_connection_ready']));
    expect(getUserById).toHaveBeenCalledWith('00000000-0000-4000-8000-000000000000');
    // A call that hangs is over before the next one, 20 seconds later.
    expect((getServiceClient as jest.Mock).mock.calls[0][0].timeoutMs).toBeLessThan(20_000);
});

test('an outage is counted, not reported three times a minute', async () => {
    service((index) => (index ? { data: null, error: { message: 'fetch failed' } } : { data: 'kept', error: null }), { status: 0, message: 'fetch failed' });
    const response = await call();
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({ kept: 1, opened: 0, failed: 9, signIn: false });
    expect(logError).not.toHaveBeenCalled();
    expect(logWarn).not.toHaveBeenCalled();
});
