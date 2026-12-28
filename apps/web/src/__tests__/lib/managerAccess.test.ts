import type { ManagerAccess } from '@/lib/bizContextResolver';
import { canAddBranches, canEditBusiness } from '@/lib/managerAccess';

test('the business itself is changed by its owner, a co-owner and a platform admin, and by nobody else', () => {
    expect(canEditBusiness({ access: 'owner' })).toBe(true);
    expect(canEditBusiness({ access: 'super_admin' })).toBe(true);
    // No other right opens the cabinet today; if one ever does, it does not open the settings by itself.
    expect(canEditBusiness({ access: 'administrator' as ManagerAccess })).toBe(false);
});

test('a branch is added by the owner whose name is on the business and by a platform admin; a co-owner is asked about', async () => {
    const rpc = jest.fn(async (): Promise<{ data: boolean | null }> => ({ data: false }));
    const may = (access: ManagerAccess, owner: string | null) =>
        canAddBranches({ supabase: { rpc }, userId: 'me', business: owner ? { owner_id: owner } : null, access });

    expect(await may('owner', 'me')).toBe(true);
    expect(await may('super_admin', 'somebody')).toBe(true);
    expect(rpc).not.toHaveBeenCalled();

    expect(await may('owner', 'somebody')).toBe(false);
    expect(await may('owner', null)).toBe(false);
    expect(rpc).toHaveBeenCalledWith('is_super_admin');
    rpc.mockResolvedValueOnce({ data: true });
    expect(await may('owner', 'somebody')).toBe(true);
    rpc.mockResolvedValueOnce({ data: null });
    expect(await may('owner', 'somebody')).toBe(false);
});
