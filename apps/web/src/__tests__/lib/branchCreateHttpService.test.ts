import { runBranchCreateHttp } from '@/lib/branchCreateHttpService';

jest.mock('@/lib/authBiz', () => ({
  getBizContextForManagers: jest.fn(),
}));

jest.mock('@/lib/supabaseService', () => ({
  getServiceClient: jest.fn(),
}));

jest.mock('@/lib/branchCreateService', () => ({
  createBranch: jest.fn(),
}));

import { getBizContextForManagers } from '@/lib/authBiz';
import { createBranch } from '@/lib/branchCreateService';
import { getServiceClient } from '@/lib/supabaseService';

describe('branchCreateHttpService', () => {
  const mockSupabase = {
    rpc: jest.fn(),
    from: jest.fn(),
  };
  const mockServiceClient = { from: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
    (getBizContextForManagers as jest.Mock).mockResolvedValue({
      supabase: mockSupabase,
      userId: 'user-id',
      bizId: 'biz-id',
    });
    (getServiceClient as jest.Mock).mockReturnValue(mockServiceClient);
    mockSupabase.from.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
    });
  });

  test('returns forbidden when user is not super admin', async () => {
    mockSupabase.rpc.mockResolvedValue({
      data: false,
      error: null,
    });

    const response = await runBranchCreateHttp(
      new Request('http://localhost/api/branches/create', {
        method: 'POST',
        body: JSON.stringify({ name: 'Branch' }),
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(body.error).toBe('forbidden');
  });

  test('delegates valid request to createBranch service', async () => {
    mockSupabase.rpc.mockResolvedValue({
      data: true,
      error: null,
    });
    (createBranch as jest.Mock).mockResolvedValue({
      ok: true,
      data: { id: 'branch-id' },
    });

    const response = await runBranchCreateHttp(
      new Request('http://localhost/api/branches/create', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Branch' }),
      }),
    );
    const body = await response.json();

    expect(createBranch).toHaveBeenCalledWith({
      admin: mockServiceClient,
      bizId: 'biz-id',
      body: { name: 'Branch' },
    });
    expect(response.status).toBe(200);
    expect(body.data.id).toBe('branch-id');
  });

  const request = () => new Request('http://localhost/api/branches/create', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Branch' }),
  });
  const ownerLookup = (result: { data: unknown; error: unknown }) => mockSupabase.from.mockReturnValue({
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue(result),
  });

  test.each([
    ['the super admin RPC errors', () => mockSupabase.rpc.mockResolvedValue({ data: null, error: { message: 'connection reset' } })],
    ['the super admin RPC throws', () => mockSupabase.rpc.mockRejectedValue(new Error('socket hang up'))],
    ['the owner lookup errors', () => {
      mockSupabase.rpc.mockResolvedValue({ data: false, error: null });
      ownerLookup({ data: null, error: { message: 'connection reset' } });
    }],
  ])('answers 503 service_unavailable, not 403, when %s', async (_name, arrange) => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    arrange();

    const response = await runBranchCreateHttp(request());
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.error).toBe('service_unavailable');
    expect(JSON.stringify(body)).not.toContain('connection reset');
    expect(createBranch).not.toHaveBeenCalled();
    jest.restoreAllMocks();
  });

  test('a failed super admin check does not block the owner of the business', async () => {
    mockSupabase.rpc.mockResolvedValue({ data: null, error: { message: 'connection reset' } });
    ownerLookup({ data: { id: 'biz-id' }, error: null });
    (createBranch as jest.Mock).mockResolvedValue({ ok: true, data: { id: 'branch-id' } });

    const response = await runBranchCreateHttp(request());

    expect(response.status).toBe(200);
  });

  describe('the hours sent with the branch', () => {
    const schedule = [1, 2, 3, 4, 5, 6, 0].map((day) => ({ day_of_week: day, intervals: day ? [{ start: '09:00', end: '20:00' }] : [], breaks: [] }));
    const send = async (body: Record<string, unknown>, rpc = jest.fn().mockResolvedValue({ data: null, error: null })) => {
      mockSupabase.rpc.mockResolvedValue({ data: true, error: null });
      (getServiceClient as jest.Mock).mockReturnValue({ ...mockServiceClient, rpc });
      (createBranch as jest.Mock).mockResolvedValue({ ok: true, data: { id: 'branch-id' } });
      const response = await runBranchCreateHttp(new Request('http://localhost/api/branches/create', { method: 'POST', body: JSON.stringify({ name: 'Branch', ...body }) }));
      return { response, body: await response.json(), rpc };
    };

    test('are saved right after it', async () => {
      const { response, body, rpc } = await send({ schedule });
      expect(response.status).toBe(200);
      expect(body.data).toEqual({ id: 'branch-id', schedule_saved: true });
      expect(rpc).toHaveBeenCalledWith('replace_branch_schedule', { p_biz: 'biz-id', p_branch: 'branch-id', p_actor: 'user-id', p_days: schedule });
      // The branch itself gets only its own fields.
      expect(createBranch).toHaveBeenCalledWith(expect.objectContaining({ body: { name: 'Branch' } }));
    });

    test('not saved: the branch stays, and the answer says so', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const { response, body } = await send({ schedule }, jest.fn().mockResolvedValue({ data: null, error: { message: 'timeout' } }));
      expect(response.status).toBe(200);
      expect(body.data).toEqual({ id: 'branch-id', schedule_saved: false });
      jest.restoreAllMocks();
    });

    test('that are not a week stop the form before the branch is saved', async () => {
      const { response, body } = await send({ schedule: schedule.slice(1) });
      expect(response.status).toBe(400);
      expect(body.error).toBe('validation');
      expect(createBranch).not.toHaveBeenCalled();
    });

    test('without them the answer is what it was', async () => {
      const { body, rpc } = await send({});
      expect(body.data).toEqual({ id: 'branch-id' });
      expect(rpc).not.toHaveBeenCalled();
    });
  });

  test('allows the owner of the selected business to create a branch', async () => {
    mockSupabase.rpc.mockResolvedValue({ data: false, error: null });
    mockSupabase.from.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'biz-id' }, error: null }),
    });
    (createBranch as jest.Mock).mockResolvedValue({
      ok: true,
      data: { id: 'owner-branch-id' },
    });

    const response = await runBranchCreateHttp(
      new Request('http://localhost/api/branches/create', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Owner Branch', address: 'Manual address' }),
      }),
    );

    expect(response.status).toBe(200);
    expect(createBranch).toHaveBeenCalledWith(expect.objectContaining({
      bizId: 'biz-id',
      body: { name: 'Owner Branch', address: 'Manual address' },
    }));
  });
});
