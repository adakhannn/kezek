import { viewerAnswer } from '@/__tests__/helpers/viewerAnswer';
import { runMyRolesHttp } from '@/lib/myRolesHttpService';
import { createRequestSupabaseClient } from '@/lib/requestAuthContext';

jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('next/headers', () => ({ headers: async () => new Headers({ authorization: `Bearer h.${Buffer.from(JSON.stringify({ sub: ME })).toString('base64url')}.s` }) }));
jest.mock('@/lib/requestAuthContext', () => ({ createRequestSupabaseClient: jest.fn() }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn(), logDebug: jest.fn() }));

const ME = '11111111-1111-4111-8111-111111111111';
const request = () => new Request('http://localhost/api/me/roles');

describe('GET /api/me/roles (audit M8)', () => {
    const user = { auth: { getUser: jest.fn() }, rpc: jest.fn() };
    const account = (extra: Record<string, unknown> = {}) => user.rpc.mockResolvedValue({ data: viewerAnswer(ME, extra), error: null });

    beforeEach(() => {
        jest.clearAllMocks();
        (createRequestSupabaseClient as jest.Mock).mockResolvedValue(user);
        user.auth.getUser.mockResolvedValue({ data: { user: { id: ME } }, error: null });
        account();
    });

    test('a client has no role', async () => {
        const response = await runMyRolesHttp(request());
        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toEqual({ ok: true, data: { isBusinessManager: false, isStaff: false, isSuperAdmin: false } });
    });

    test.each([['owner', 'isBusinessManager'], ['staff_card', 'isStaff'], ['super_admin', 'isSuperAdmin']])('%s of the account is %s', async (column, role) => {
        account({ [column]: true });
        await expect((await runMyRolesHttp(request())).json()).resolves.toEqual({ ok: true, data: { isBusinessManager: false, isStaff: false, isSuperAdmin: false, [role]: true } });
    });

    // The tab «Работа» opens the cards of the person: who has been dismissed may still have the role.
    test('the role of a master without an active card is not a tab', async () => {
        account({ staff_role: true });
        await expect((await runMyRolesHttp(request())).json()).resolves.toMatchObject({ data: { isStaff: false } });
    });

    // The app waits for this answer at every start (W-006).
    test('the token of the app is checked and the account is read at the same time, in one question', async () => {
        let checked: () => void = () => {};
        user.auth.getUser.mockReturnValue(new Promise((resolve) => { checked = () => resolve({ data: { user: { id: ME } }, error: null }); }));
        const response = runMyRolesHttp(request());
        await new Promise((resolve) => { setImmediate(resolve); });
        expect(user.rpc.mock.calls).toEqual([['viewer_account']]);
        checked();
        expect((await response).status).toBe(200);
        expect(user.rpc).toHaveBeenCalledTimes(1);
    });

    test('a failed read is 503, not a missing role', async () => {
        user.rpc.mockResolvedValue({ data: null, error: { message: 'down' } });
        const response = await runMyRolesHttp(request());
        expect(response.status).toBe(503);
        await expect(response.json()).resolves.toMatchObject({ ok: false, error: 'service_unavailable' });
        // The app remembers the roles it was told: a database that does not know one of them yet must not take the tab away.
        account({ owner: undefined });
        expect((await runMyRolesHttp(request())).status).toBe(503);
    });

    test('signed out is 401, whatever has been read ahead', async () => {
        account({ owner: true });
        user.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
        expect((await runMyRolesHttp(request())).status).toBe(401);
    });
});
