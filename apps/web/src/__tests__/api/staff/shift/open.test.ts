jest.mock('@/lib/finance/calendar', () => ({ isFinanceDate: jest.requireActual('@/lib/finance/calendar').isFinanceDate, readFinanceCalendar: jest.fn(async () => ({ date: '2024-01-15', todayDate: '2024-01-15', timezone: 'Asia/Bishkek' })) }));
import { POST } from '@/app/api/staff/shift/open/route';

jest.mock('@/lib/authBiz', () => ({
    getStaffContextForRequest: jest.fn(),
}));

jest.mock('@/lib/rateLimit', () => ({
    checkVerifiedPrincipalRateLimit: jest.fn(async () => ({success: true})),
    withRateLimit: jest.fn((req, config, handler) => handler()),
    RateLimitConfigs: {
        critical: {},
    },
}));

jest.mock('@/lib/scheduling/read', () => ({ readScheduledDay: jest.fn() }));

import { getStaffContextForRequest } from '@/lib/authBiz';
import { readScheduledDay } from '@/lib/scheduling/read';

const BRANCH = '11111111-1111-4111-8111-111111111111';

/** The master's day in the published schedule: hours from `start`, or none. */
function scheduled(start: Date | null, day: Record<string, unknown> = {}) {
    jest.mocked(readScheduledDay).mockResolvedValue({
        ymd: '2024-01-15',
        day: { date: '2024-01-15', branch_id: BRANCH, source: start ? 'week' : 'unconfigured', intervals: start ? [{ start: '09:00', end: '18:00' }] : [], breaks: [], ...day },
        expectedStart: start,
    } as never);
}

describe('/api/staff/shift/open', () => {
    const mockSupabase = {
        auth: {
            getUser: jest.fn(),
        },
        from: jest.fn(),
        rpc: jest.fn(),
    };
    const open = () => POST(new Request('http://localhost/api/staff/shift/open', { method: 'POST' }));
    const opened = (shift: Record<string, unknown> = {}) => mockSupabase.rpc.mockResolvedValue({
        data: { ok: true, action: 'created', shift: { id: 'new-shift-id', shift_date: '2024-01-15', status: 'open', opened_at: '2024-01-15T10:00:00Z', ...shift } },
        error: null,
    });

    beforeEach(() => {
        jest.clearAllMocks();
        mockSupabase.rpc.mockReset();

        mockSupabase.auth.getUser.mockResolvedValue({
            data: {
                user: {
                    id: 'user-uuid',
                },
            },
        });

        (getStaffContextForRequest as jest.Mock).mockResolvedValue({
            supabase: mockSupabase,
            staffId: 'test-staff-id',
            bizId: 'test-biz-id',
            branchId: BRANCH,
        });
        scheduled(new Date('2024-01-15T03:00:00Z'));
    });

    test('opens the shift on a day with published hours, in the branch of that day', async () => {
        scheduled(new Date('2024-01-15T03:00:00Z'), { branch_id: '22222222-2222-4222-8222-222222222222' });
        opened();

        const response = await open();
        const data = await response.json();

        expect(response.status).toBe(200);
        expect(data.ok).toBe(true);
        expect(data.data.shift).toHaveProperty('id', 'new-shift-id');
        expect(readScheduledDay).toHaveBeenCalledWith('test-staff-id', 'test-biz-id', '2024-01-15');
        expect(mockSupabase.rpc).toHaveBeenCalledWith('open_staff_shift_safe', expect.objectContaining({
            p_branch_id: '22222222-2222-4222-8222-222222222222', p_shift_date: '2024-01-15', p_expected_start: '2024-01-15T03:00:00.000Z',
        }));
    });

    test('sends the phone position to the command and answers a refusal far from the branch (20261208090000)', async () => {
        const located = () => new Request('http://localhost/api/staff/shift/open', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lat: 40.5283, lon: 72.7985, accuracy: 25 }),
        });

        mockSupabase.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'SHIFT_TOO_FAR:1530:300' } });
        const far = await POST(located());
        expect(mockSupabase.rpc).toHaveBeenCalledWith('open_staff_shift_safe', expect.objectContaining({ p_lat: 40.5283, p_lon: 72.7985, p_accuracy_m: 25 }));
        expect(far.status).toBe(403);
        expect(await far.json()).toMatchObject({ ok: false, error: 'shift_too_far', details: { distance_m: 1530, radius_m: 300 } });

        mockSupabase.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'SHIFT_LOCATION_REQUIRED' } });
        const missing = await open();
        expect(mockSupabase.rpc).toHaveBeenLastCalledWith('open_staff_shift_safe', expect.objectContaining({ p_lat: null, p_lon: null, p_accuracy_m: null }));
        expect(missing.status).toBe(400);
        expect(await missing.json()).toMatchObject({ error: 'location_required' });
    });

    test.each([
        ['a day off', { source: 'absence' }],
        ['no published hours', {}],
    ])('refuses to open on %s and does not call the command', async (_name, day) => {
        scheduled(null, day);

        const response = await open();
        const data = await response.json();

        expect(response.status).toBe(400);
        expect(data.ok).toBe(false);
        expect(data.error).toBe('validation');
        expect(data.message).toContain('не назначены рабочие часы');
        expect(mockSupabase.rpc).not.toHaveBeenCalled();
    });

    test('a closed branch is named as the reason', async () => {
        scheduled(null, { source: 'week', branch_closed: true });

        const response = await open();
        const data = await response.json();

        expect(response.status).toBe(400);
        expect(data.message).toMatch(/филиал/i);
        expect(data.message).not.toContain('не назначены рабочие часы');
        expect(mockSupabase.rpc).not.toHaveBeenCalled();
    });

    test('returns 500 when RPC returns logical failure', async () => {
        mockSupabase.rpc.mockResolvedValue({
            data: {
                ok: false,
                error: 'Смена уже открыта на эту дату',
            },
            error: null,
        });

        const response = await open();
        const data = await response.json();

        expect(response.status).toBe(500);
        expect(data.ok).toBe(false);
        expect(data.error).toBe('internal');
        expect(data.message).toContain('Смена уже открыта');
    });

    test('returns 500 when RPC returns database error', async () => {
        mockSupabase.rpc.mockResolvedValue({
            data: null,
            error: {
                message: 'Database error',
                code: 'PGRST301',
            },
        });

        const response = await open();
        const data = await response.json();

        expect(response.status).toBe(500);
        expect(data.ok).toBe(false);
        expect(data.error).toBe('internal');
        expect(mockSupabase.rpc).toHaveBeenCalledTimes(1);
    });

    test('returns 401 when auth context loading fails', async () => {
        (getStaffContextForRequest as jest.Mock).mockRejectedValue(new Error('UNAUTHORIZED'));

        const response = await open();
        const data = await response.json();

        expect(response.status).toBe(401);
        expect(data.ok).toBe(false);
        expect(data.error).toBe('auth');
    });

    test('counts how late the shift is from the start of the published hours', async () => {
        scheduled(new Date(Date.now() - 60 * 60000));
        opened({ late_minutes: 60 });

        const response = await open();

        expect(response.status).toBe(200);
        expect((await response.json()).ok).toBe(true);
        expect(mockSupabase.rpc).toHaveBeenCalledWith('open_staff_shift_safe', expect.objectContaining({ p_late_minutes: 60 }));
    });
});
