import type { SupabaseClient } from '@supabase/supabase-js';

import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { isFinanceDate, readFinanceCalendar } from '@/lib/finance/calendar';
import { readScheduledDay } from '@/lib/scheduling/read';
import { financeCommandFailure } from '@/lib/staffShift/financeCommand';

type Result = { ok: true; shift: Record<string, unknown> } | { ok: false; statusCode: number; errorType: 'validation' | 'forbidden' | 'internal' | 'service_unavailable' | 'section_off'; message: string; details?: Record<string, unknown> };
export async function runDashboardStaffShiftOpen({ req, supabase, admin, bizId, staffId, staff }: {
    req: Request; supabase: SupabaseClient; admin: SupabaseClient; bizId: string; staffId: string; staff: { branch_id: string | null };
}): Promise<Result> {
    const dateParam = new URL(req.url).searchParams.get('date');
    if (dateParam && !isFinanceDate(dateParam)) return { ok: false, statusCode: 400, errorType: 'validation', message: 'Неверная дата смены.' };
    const calendar = await readFinanceCalendar(supabase, bizId, staffId, dateParam ?? undefined);
    const ymd = calendar.date;
    if (ymd > calendar.todayDate) return { ok: false, statusCode: 409, errorType: 'validation', message: 'Будущую смену открыть нельзя.' };
    const { data: existing, error: readError } = await admin.from('staff_shifts').select('id,status')
        .eq('staff_id', staffId).eq('biz_id', bizId).eq('shift_date', ymd).maybeSingle();
    if (readError) return financeCommandFailure(readError);
    if (!existing && ymd !== calendar.todayDate) return { ok: false, statusCode: 409, errorType: 'validation', message: 'За прошлый день можно повторно открыть только существующую смену с сохранённым временем открытия.' };
    if (!existing && !staff.branch_id) return { ok: false, statusCode: 400, errorType: 'validation', message: 'У сотрудника не указан филиал.' };
    // A reopened shift keeps its opening time and branch.
    const scheduled = existing ? null : await readScheduledDay(staffId, bizId, ymd);
    if (scheduled && !scheduled.expectedStart) return { ok: false, statusCode: 400, errorType: 'validation', message: scheduled.day.branch_closed ? serverStaffRu['server.staff.branchClosedToday'] : 'На этот день не назначены рабочие часы. Сначала настройте график сотрудника.' };
    const expectedStart = scheduled?.expectedStart ?? null;
    const now = new Date();
    const { data, error } = await supabase.rpc('open_staff_shift_safe', {
        p_staff_id: staffId, p_biz_id: bizId, p_branch_id: scheduled?.day.branch_id ?? staff.branch_id,
        p_shift_date: ymd, p_opened_at: now.toISOString(), p_expected_start: expectedStart?.toISOString() ?? null,
        p_late_minutes: expectedStart ? Math.max(0, Math.round((now.getTime() - expectedStart.getTime()) / 60000)) : 0,
    });
    if (error) return financeCommandFailure(error);
    if (!data?.ok || !data.shift) return financeCommandFailure({ message: 'Unconfirmed shift open' });
    return { ok: true, shift: data.shift };
}
