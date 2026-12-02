import { approveStaffApplication } from '@/lib/staffApplicationApprovalService';
import { runStaffRestore } from '@/lib/staffRestoreService';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/staffSchedule', () => ({ initializeStaffSchedule: jest.fn() }));

const limitError = { code: 'P0001', message: 'STAFF_LIMIT_REACHED:5:5:studio', details: null, hint: null };

describe('the master limit of the plan on the staff paths (tariffs)', () => {
    test('restoring a master over the limit answers 409 plan_limit', async () => {
        const chain = { update: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis() };
        chain.eq.mockReturnValueOnce(chain).mockResolvedValueOnce({ error: limitError });
        const admin = { from: jest.fn(() => chain) };
        const result = await runStaffRestore({
            admin: admin as never,
            roleAdmin: { from: jest.fn() } as never,
            bizId: 'biz',
            staffId: 'staff',
            checkResourceBelongsToBiz: jest.fn().mockResolvedValue({ data: { id: 'staff', biz_id: 'biz', user_id: null, is_active: false } }),
        });
        expect(result).toMatchObject({
            ok: false,
            status: 409,
            error: 'plan_limit',
            details: { code: 'STAFF_LIMIT_REACHED', limit: 5, plan: 'studio', upgrade_to: 'salon' },
        });
    });

    test('approving an application over the limit answers 409 plan_limit', async () => {
        const admin = { rpc: jest.fn().mockResolvedValue({ data: null, error: limitError }) };
        const result = await approveStaffApplication({
            admin: admin as never, applicationId: 'app', reviewerUserId: 'owner', branchId: 'branch', isActive: true,
        });
        expect(result).toMatchObject({ ok: false, status: 409, error: 'plan_limit', message: expect.stringContaining('«Студия»') });
    });
});
