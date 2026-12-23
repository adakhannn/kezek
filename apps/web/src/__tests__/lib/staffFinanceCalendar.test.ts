import { runOpenStaffShift } from '@/lib/staffShiftOpenService';
import { runSaveStaffShiftItems } from '@/lib/staffShiftItemsService';
import { readFinanceCalendar } from '@/lib/finance/calendar';
import { getServiceClient } from '@/lib/supabaseService';
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn(), logDebug: jest.fn() }));
const calendar = { date: '2026-11-08', todayDate: '2026-11-08', timezone: 'America/New_York', dayStart: '2026-11-08T05:00Z', dayEnd: '2026-11-09T05:00Z', dayHours: 24 };
function setup() {
    const client = { rpc: jest.fn(async (name: string) => ({ data: name === 'read_staff_finance_calendar' ? calendar : { ok: true, shift: { id: 'shift' } }, error: null })), from: jest.fn() };
    // The schedule is read with the service client: the time zone of the business and the resolved day.
    const business: any = { select: jest.fn(() => business), eq: jest.fn(() => business), single: jest.fn(async () => ({ data: { tz: 'America/New_York' }, error: null })) };
    const service = { from: jest.fn(() => business), rpc: jest.fn(async () => ({ data: { days: [{ branch_id: 'branch', tz: 'America/New_York', intervals: [{ start: '09:00', end: '18:00' }] }] }, error: null })) };
    jest.mocked(getServiceClient).mockReturnValue(service as never);
    return { client, service };
}
test('Open uses the business date and its actual timezone for the schedule start when the UTC day differs', async () => {
    const { client, service } = setup();
    const result = await runOpenStaffShift({ supabase: client as never, staffId: 'staff', bizId: 'biz', branchId: 'branch', now: new Date('2026-11-09T02:00Z') });
    expect(result.ok).toBe(true);
    expect(service.rpc).toHaveBeenCalledWith('read_staff_schedule', { p_staff: 'staff', p_biz: 'biz', p_from: '2026-11-08', p_to: '2026-11-08' });
    expect(client.rpc).toHaveBeenCalledWith('open_staff_shift_safe', expect.objectContaining({ p_shift_date: '2026-11-08', p_expected_start: '2026-11-08T14:00:00.000Z', p_late_minutes: 720 }));
});
test('Open fences a draft selected on a different business day before any command', async () => {
    const { client } = setup(); expect(await runOpenStaffShift({ supabase: client as never, staffId: 'staff', bizId: 'biz', branchId: 'branch', requestedDate: '2026-11-09' })).toMatchObject({ ok: false, status: 409 });
    expect(client.rpc).toHaveBeenCalledTimes(1); expect(client.from).not.toHaveBeenCalled();
});
test('Save does not guess default date: SQL resolves existing ID or business today atomically', async () => {
    const client = { rpc: jest.fn().mockResolvedValue({ data: { ok: true, shift_id: 'shift', revision: 8, items: [] }, error: null }) };
    expect(await runSaveStaffShiftItems({ supabase: client, staffId: 'staff', bizId: 'biz', actorId: 'actor', items: [], isOwnerMode: true, useServiceClient: false, expectedShiftId: 'shift', expectedRevision: 7 })).toMatchObject({ ok: true });
    expect(client.rpc).toHaveBeenCalledWith('save_staff_shift_command', expect.objectContaining({ p_shift_date: null, p_expected_shift_id: 'shift', p_expected_revision: 7 }));
});
test('malformed calendar is not acknowledged as a writable default day', async () => {
    const client = { rpc: jest.fn().mockResolvedValue({ data: { ...calendar, dayHours: 25 }, error: null }) };
    await expect(readFinanceCalendar(client as never, 'biz','staff')).rejects.toThrow('Invalid business calendar');
});
