import { listManagedBusinessRoles } from '@/lib/businessManagerAccess';
import { runMyRolesHttp } from '@/lib/myRolesHttpService';
import { createRequestSupabaseClient } from '@/lib/requestAuthContext';
import { getServiceClient } from '@/lib/supabaseService';

jest.mock('@/lib/requestAuthContext', () => ({ createRequestSupabaseClient: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/businessManagerAccess', () => ({ listManagedBusinessRoles: jest.fn() }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn(), logDebug: jest.fn() }));

const request = () => new Request('http://localhost/api/me/roles');

describe('GET /api/me/roles (audit M8)', () => {
    const user = { auth: { getUser: jest.fn() }, rpc: jest.fn() };
    let staff: { count: number | null; error: unknown };
    const eq = jest.fn();

    beforeEach(() => {
        jest.clearAllMocks();
        staff = { count: 0, error: null };
        const chain: Record<string, unknown> = { select: () => chain, eq: (...args: unknown[]) => { eq(...args); return chain; } };
        chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(staff).then(resolve);
        (getServiceClient as jest.Mock).mockReturnValue({ from: () => chain });
        (createRequestSupabaseClient as jest.Mock).mockResolvedValue(user);
        (listManagedBusinessRoles as jest.Mock).mockResolvedValue(new Map());
        user.auth.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
        user.rpc.mockResolvedValue({ data: false, error: null });
    });

    test('a client has no role', async () => {
        const response = await runMyRolesHttp(request());
        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toEqual({ ok: true, data: { isBusinessManager: false, isStaff: false, isSuperAdmin: false } });
    });

    test('each role comes from its own rule; only active cards of the caller count', async () => {
        (listManagedBusinessRoles as jest.Mock).mockResolvedValue(new Map([['biz-1', 'owner']]));
        staff.count = 2;
        user.rpc.mockResolvedValue({ data: true, error: null });
        await expect((await runMyRolesHttp(request())).json()).resolves.toMatchObject({ data: { isBusinessManager: true, isStaff: true, isSuperAdmin: true } });
        expect(eq.mock.calls).toEqual([['user_id', 'user-1'], ['is_active', true]]);
    });

    test.each([
        ['businesses', () => (listManagedBusinessRoles as jest.Mock).mockRejectedValue(new Error('down'))],
        ['staff cards', () => { staff = { count: null, error: { message: 'down' } }; }],
        ['super admin', () => user.rpc.mockResolvedValue({ data: null, error: { message: 'down' } })],
    ])('a failed read of %s is 503, not a missing role', async (_name, fail) => {
        fail();
        const response = await runMyRolesHttp(request());
        expect(response.status).toBe(503);
        await expect(response.json()).resolves.toMatchObject({ ok: false, error: 'service_unavailable' });
    });

    test('signed out is 401', async () => {
        user.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
        expect((await runMyRolesHttp(request())).status).toBe(401);
        expect(getServiceClient).not.toHaveBeenCalled();
    });
});
