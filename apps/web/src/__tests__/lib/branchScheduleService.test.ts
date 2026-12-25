import {
  getBranchSchedule,
  parseBranchWeek,
  saveNewBranchWeek,
  type BranchScheduleAdminLike,
} from '@/lib/branchScheduleService';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

describe('the week of a new branch', () => {
  const day = (day_of_week: number, intervals = [{ start: '09:00', end: '20:00' }], breaks: Array<{ start: string; end: string }> = []) => ({ day_of_week, intervals, breaks });
  const week = [1, 2, 3, 4, 5, 6].map((number) => day(number)).concat(day(0, []));

  test('seven weekdays with at least one open day', () => {
    expect(parseBranchWeek(week)).toEqual(week);
    // What is not a part of the hours does not reach the database.
    expect(parseBranchWeek(week.map((row) => ({ ...row, branch_id: 'other' })))).toEqual(week);
  });

  test.each([
    ['not a list', { 1: day(1) }],
    ['six days', week.slice(1)],
    ['the same day twice', [...week.slice(0, 6), day(1)]],
    ['a day that does not exist', [...week.slice(0, 6), day(7)]],
    ['closed all week', week.map((row) => ({ ...row, intervals: [] }))],
    ['the end before the start', [day(1, [{ start: '20:00', end: '09:00' }]), ...week.slice(1)]],
    ['a break outside the hours', [day(1, [{ start: '09:00', end: '12:00' }], [{ start: '13:00', end: '14:00' }]), ...week.slice(1)]],
    ['a day without ranges', [{ day_of_week: 1 }, ...week.slice(1)]],
    ['no day at all', [null, ...week.slice(1)]],
  ])('%s is not a week', (_name, value) => {
    expect(parseBranchWeek(value)).toBeNull();
  });

  test('is saved by the same command as the hours editor; a failure is told', async () => {
    const rpc = jest.fn().mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: null, error: { message: 'timeout' } });
    const save = () => saveNewBranchWeek({ rpc } as never, { bizId: 'biz-1', branchId: 'branch-1', actorId: 'owner-1', week });
    expect(await save()).toBe(true);
    expect(rpc).toHaveBeenCalledWith('replace_branch_schedule', { p_biz: 'biz-1', p_branch: 'branch-1', p_actor: 'owner-1', p_days: week });
    expect(await save()).toBe(false);
  });
});

describe('branchScheduleService', () => {
  const branchId = 'branch-uuid';
  const bizId = 'biz-uuid';

  function createAdmin() {
    return {
      from: jest.fn(),
    } as unknown as jest.Mocked<BranchScheduleAdminLike>;
  }

  function createBranchLookupQuery(result: { data: unknown; error: unknown }) {
    return {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue(result),
    };
  }

  function createScheduleSelectQuery(result: { data: unknown; error: unknown }) {
    return {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      order: jest.fn().mockResolvedValue(result),
    };
  }

  test('returns not_found when branch is missing', async () => {
    const admin = createAdmin();
    admin.from.mockReturnValueOnce(
      createBranchLookupQuery({
        data: null,
        error: null,
      }),
    );

    const result = await getBranchSchedule({ admin, branchId, bizId });

    expect(result).toEqual({
      ok: false,
      error: 'not_found',
      message: 'Филиал не найден',
      status: 404,
    });
  });

  test('loads schedule successfully', async () => {
    const admin = createAdmin();
    admin.from
      .mockReturnValueOnce(
        createBranchLookupQuery({
          data: { id: branchId, biz_id: bizId },
          error: null,
        }),
      )
      .mockReturnValueOnce(
        createScheduleSelectQuery({
          data: [
            {
              day_of_week: 1,
              intervals: [{ start: '09:00', end: '18:00' }],
              breaks: [],
            },
          ],
          error: null,
        }),
      );

    const result = await getBranchSchedule({ admin, branchId, bizId });

    expect(result).toEqual({
      ok: true,
      data: {
        schedule: [
          {
            day_of_week: 1,
            intervals: [{ start: '09:00', end: '18:00' }],
            breaks: [],
          },
        ],
      },
    });
  });
});
