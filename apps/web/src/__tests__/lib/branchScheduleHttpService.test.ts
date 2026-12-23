import { runGetBranchScheduleHttp, runSaveBranchScheduleHttp } from '@/lib/branchScheduleHttpService';

jest.mock('@/lib/authBiz', () => ({
  getBizContextForManagers: jest.fn(),
}));

jest.mock('@/lib/routeParams', () => ({
  getRouteParamUuid: jest.fn(),
}));

jest.mock('@/lib/supabaseService', () => ({
  getServiceClient: jest.fn(),
}));

jest.mock('@/lib/branchScheduleService', () => ({
  getBranchSchedule: jest.fn(),
}));

import { getBizContextForManagers } from '@/lib/authBiz';
import { getRouteParamUuid } from '@/lib/routeParams';
import { getServiceClient } from '@/lib/supabaseService';
import { getBranchSchedule } from '@/lib/branchScheduleService';

describe('branchScheduleHttpService', () => {
  const context = { params: { id: 'branch-1' } };
  const admin = { from: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
    (getRouteParamUuid as jest.Mock).mockResolvedValue('branch-1');
    (getBizContextForManagers as jest.Mock).mockResolvedValue({ bizId: 'biz-1', userId: 'manager-1' });
    (getServiceClient as jest.Mock).mockReturnValue(admin);
  });

  test('loads branch schedule via service layer', async () => {
    (getBranchSchedule as jest.Mock).mockResolvedValue({
      ok: true,
      data: { schedule: [{ day_of_week: 1, intervals: [], breaks: [] }] },
    });

    const response = await runGetBranchScheduleHttp(new Request('http://localhost'), context);
    const body = await response.json();

    expect(getBranchSchedule).toHaveBeenCalledWith({
      admin,
      branchId: 'branch-1',
      bizId: 'biz-1',
    });
    expect(response.status).toBe(200);
    expect(body.data.schedule).toHaveLength(1);
  });

  test('saves the hours with one database command, on behalf of the signed-in manager', async () => {
    const rpc = jest.fn().mockResolvedValue({ error: null });
    (getServiceClient as jest.Mock).mockReturnValue({ rpc });
    const schedule = [{ day_of_week: 1, intervals: [], breaks: [] }];

    const response = await runSaveBranchScheduleHttp(
      new Request('http://localhost', { method: 'POST', body: JSON.stringify({ schedule }) }),
      context,
    );

    expect(response.status).toBe(200);
    expect((await response.json()).ok).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('replace_branch_schedule', { p_biz: 'biz-1', p_branch: 'branch-1', p_actor: 'manager-1', p_days: schedule });
  });

  test('a branch of another business is not found; wrong hours are a validation error', async () => {
    const rpc = jest.fn().mockResolvedValue({ error: { message: 'SCHEDULE_INVALID_BRANCH' } });
    (getServiceClient as jest.Mock).mockReturnValue({ rpc });
    const save = () => runSaveBranchScheduleHttp(new Request('http://localhost', { method: 'POST', body: '{"schedule":[]}' }), context);
    expect((await save()).status).toBe(404);
    rpc.mockResolvedValue({ error: { message: 'SCHEDULE_INVALID' } });
    expect((await save()).status).toBe(400);
  });
});
