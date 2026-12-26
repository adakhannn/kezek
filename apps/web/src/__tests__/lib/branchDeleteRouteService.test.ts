import { runBranchDeleteRoute } from '@/lib/branchDeleteRouteService';

jest.mock('@/lib/branchDeleteService', () => ({
    runBranchDelete: jest.fn(),
}));

import { runBranchDelete } from '@/lib/branchDeleteService';

describe('branchDeleteRouteService', () => {
    const supabase = {
        rpc: jest.fn(),
    };

    const admin = {};

    beforeEach(() => {
        jest.clearAllMocks();
    });

    test('returns forbidden when user is not super admin', async () => {
        supabase.rpc.mockResolvedValue({
            data: false,
            error: null,
        });

        const result = await runBranchDeleteRoute({
            supabase,
            admin,
            branchId: 'branch-1',
            bizId: 'biz-1',
            userId: 'user-1',
        });

        expect(result).toEqual({
            ok: false,
            status: 403,
            error: 'forbidden',
            message: 'Удалить филиал может только команда Kelchi',
        });
    });

    test.each([
        ['an RPC error', () => supabase.rpc.mockResolvedValue({ data: null, error: { message: 'connection reset' } })],
        ['a thrown RPC', () => supabase.rpc.mockRejectedValue(new Error('socket hang up'))],
    ])('answers 503 service_unavailable, not 403, when the super admin check fails with %s', async (_name, arrange) => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        arrange();

        const result = await runBranchDeleteRoute({
            supabase,
            admin,
            branchId: 'branch-1',
            bizId: 'biz-1',
            userId: 'user-1',
        });

        expect(result).toMatchObject({ ok: false, status: 503, error: 'service_unavailable' });
        expect(runBranchDelete).not.toHaveBeenCalled();
        jest.restoreAllMocks();
    });

    test('delegates to branch delete service for super admins', async () => {
        supabase.rpc.mockResolvedValue({
            data: true,
            error: null,
        });
        (runBranchDelete as jest.Mock).mockResolvedValue({
            ok: true,
        });

        const result = await runBranchDeleteRoute({
            supabase,
            admin,
            branchId: 'branch-1',
            bizId: 'biz-1',
            userId: 'user-1',
        });

        expect(runBranchDelete).toHaveBeenCalledWith({
            admin,
            branchId: 'branch-1',
            bizId: 'biz-1',
        });
        expect(result).toEqual({ ok: true });
    });
});
