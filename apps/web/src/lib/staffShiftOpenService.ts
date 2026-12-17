import type { SupabaseClient } from '@supabase/supabase-js';

import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { databaseErrorMessage, publicErrorMessage } from '@/lib/apiErrorHandler';
import { isFinanceDate, readFinanceCalendar } from '@/lib/finance/calendar';
import { logDebug, logError, logWarn } from '@/lib/log';
import { explicitSchedulingEnabled } from '@/lib/scheduling/config';
import { readScheduledDay } from '@/lib/scheduling/read';
import { sectionOffFailure } from '@/lib/sections/sectionOff';
import { isConflictSqlState } from '@/lib/sqlConflict';
import { dateAtTz } from '@/lib/time';

type ShiftOpenContext = {
    supabase: SupabaseClient;
    staffId: string;
    bizId: string;
    branchId: string | null;
    /** The phone's position when the master opens the shift (20261208090000: only near the branch). */
    position?: ShiftOpenPosition | null;
};

export type ShiftOpenPosition = { lat: number; lon: number; accuracy: number | null };

/** The position from a request body ({ lat, lon, accuracy }); null when absent or malformed. */
export function shiftOpenPositionFromBody(body: unknown): ShiftOpenPosition | null {
    if (!body || typeof body !== 'object') return null;
    const { lat, lon, accuracy } = body as Record<string, unknown>;
    const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
    if (!finite(lat) || !finite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    return { lat, lon, accuracy: finite(accuracy) && accuracy >= 0 ? accuracy : null };
}

/** The near-branch refusals of open_staff_shift_safe, as answers the app and the site understand. */
function shiftLocationFailure(message: string): ShiftOpenFailure | null {
    const far = /SHIFT_TOO_FAR:(\d+):(\d+)/.exec(message);
    if (far) {
        return {
            ok: false, status: 403, error: 'shift_too_far',
            message: serverStaffRu['server.staff.shiftTooFar'].replace('{distance}', far[1]).replace('{radius}', far[2]),
            details: { distance_m: Number(far[1]), radius_m: Number(far[2]) },
        };
    }
    if (message.includes('SHIFT_LOCATION_REQUIRED')) {
        return { ok: false, status: 400, error: 'location_required', message: serverStaffRu['server.staff.shiftLocationRequired'] };
    }
    if (message.includes('SHIFT_LOCATION_IMPRECISE')) {
        return { ok: false, status: 400, error: 'location_imprecise', message: serverStaffRu['server.staff.shiftLocationImprecise'] };
    }
    return null;
}

type ShiftOpenRpcResult = {
    ok: boolean;
    error?: string;
    action?: string;
    shift?: unknown;
};

type ShiftOpenFailure = {
    ok: false;
    status: 400 | 403 | 409 | 500;
    error: 'section_off' | 'validation' | 'forbidden' | 'internal' | 'shift_too_far' | 'location_required' | 'location_imprecise';
    message: string;
    details?: Record<string, unknown>;
};

type ShiftOpenSuccess = {
    ok: true;
    status: 200;
    shift: unknown;
};

type ShiftOpenResult = ShiftOpenFailure | ShiftOpenSuccess;

export async function runOpenStaffShift({
    supabase,
    staffId,
    bizId,
    branchId,
    position = null,
    now = new Date(),
    requestedDate,
}: ShiftOpenContext & { now?: Date; requestedDate?: string }): Promise<ShiftOpenResult> {
    if (requestedDate && !isFinanceDate(requestedDate)) return { ok: false, status: 400, error: 'validation', message: 'Неверная дата смены.' };
    const calendar = await readFinanceCalendar(supabase, bizId, staffId, now);
    if (requestedDate && requestedDate !== calendar.date) return { ok: false, status: 409, error: 'validation', message: 'День бизнеса изменился. Обновите смену перед открытием.' };
    const ymd = calendar.date;
    const scheduled = explicitSchedulingEnabled() ? await readScheduledDay(staffId, bizId, ymd) : null;

    const dayOffResult = scheduled
        ? scheduled.expectedStart
            ? { ok: true as const, expectedStart: scheduled.expectedStart }
            : { ok: false as const, status: 400 as const, error: 'validation' as const, message: scheduled.day.branch_closed ? serverStaffRu['server.staff.branchClosedToday'] : 'На сегодня не назначены рабочие часы. Обратитесь к руководителю.' }
        : await ensureStaffCanWorkToday({ supabase, staffId, bizId, ymd, timezone: calendar.timezone });
    if (!dayOffResult.ok) {
        return dayOffResult;
    }

    const lateMinutes =
        dayOffResult.expectedStart && now.getTime() > dayOffResult.expectedStart.getTime()
            ? Math.round((now.getTime() - dayOffResult.expectedStart.getTime()) / 60000)
            : 0;

    const { data: rpcResult, error: rpcError } = await supabase.rpc('open_staff_shift_safe', {
        p_staff_id: staffId,
        p_biz_id: bizId,
        p_branch_id: scheduled?.day.branch_id ?? branchId,
        p_shift_date: ymd,
        p_opened_at: now.toISOString(),
        p_expected_start: dayOffResult.expectedStart ? dayOffResult.expectedStart.toISOString() : null,
        p_late_minutes: lateMinutes,
        p_lat: position?.lat ?? null,
        p_lon: position?.lon ?? null,
        p_accuracy_m: position?.accuracy ?? null,
    });

    if (rpcError) {
        const off = sectionOffFailure(rpcError, 'finance');
        if (off) return off;
        const located = shiftLocationFailure(rpcError.message ?? '');
        if (located) return located;
        logError('StaffShiftOpen', 'Error calling open_staff_shift_safe RPC', rpcError);
        return {
            ok: false,
            status: isConflictSqlState(rpcError.code) ? 409 : rpcError.code === '42501' ? 403 : 500,
            error: rpcError.code === '42501' ? 'forbidden' : isConflictSqlState(rpcError.code) ? 'validation' : 'internal',
            message: databaseErrorMessage(rpcError, 'Не удалось открыть смену'),
        };
    }

    const typedResult = rpcResult as ShiftOpenRpcResult | null;
    if (!typedResult || !typedResult.ok) {
        const errorMessage = typedResult?.error || 'Не удалось открыть смену';
        logError('StaffShiftOpen', 'RPC returned error', { error: errorMessage, result: rpcResult });
        return {
            ok: false,
            status: 500,
            error: 'internal',
            message: publicErrorMessage(errorMessage, 'Не удалось открыть смену'),
        };
    }

    if (!typedResult.shift) {
        logError('StaffShiftOpen', 'RPC returned ok but no shift data', rpcResult);
        return {
            ok: false,
            status: 500,
            error: 'internal',
            message: 'Не удалось получить данные смены',
        };
    }

    logDebug('StaffShiftOpen', 'Shift opened successfully', {
        action: typedResult.action,
        shiftId: (typedResult.shift as { id?: string })?.id,
    });

    return {
        ok: true,
        status: 200,
        shift: typedResult.shift,
    };
}

async function ensureStaffCanWorkToday({
    supabase,
    staffId,
    bizId,
    ymd,
    timezone,
}: {
    supabase: SupabaseClient;
    staffId: string;
    bizId: string;
    ymd: string;
    timezone: string;
}): Promise<{ ok: true; expectedStart: Date | null } | ShiftOpenFailure> {
    const { data: timeOffs, error: timeOffError } = await supabase
        .from('staff_time_off')
        .select('id, date_from, date_to')
        .eq('biz_id', bizId)
        .eq('staff_id', staffId)
        .is('cancelled_at', null)
        .lte('date_from', ymd)
        .gte('date_to', ymd);

    if (timeOffError) {
        logWarn('StaffShiftOpen', 'Cannot load staff_time_off', timeOffError);
    }

    if (timeOffs && timeOffs.length > 0) {
        return {
            ok: false,
            status: 400,
            error: 'validation',
            message: 'Сегодня у вас выходной день. Нельзя открыть смену.',
        };
    }

    const expectedStart = await resolveExpectedStart({ supabase, staffId, bizId, ymd, timezone });
    if (!expectedStart) {
        return {
            ok: false,
            status: 400,
            error: 'validation',
            message: 'Сегодня у вас выходной день. Нельзя открыть смену.',
        };
    }

    return { ok: true, expectedStart };
}

async function resolveExpectedStart({
    supabase,
    staffId,
    bizId,
    ymd,
    timezone,
}: {
    supabase: SupabaseClient;
    staffId: string;
    bizId: string;
    ymd: string;
    timezone: string;
}): Promise<Date | null> {
    const { data: dateRule, error: dateRuleError } = await supabase
        .from('staff_schedule_rules')
        .select('intervals, is_active')
        .eq('biz_id', bizId)
        .eq('staff_id', staffId)
        .eq('kind', 'date')
        .eq('date_on', ymd)
        .eq('is_active', true)
        .maybeSingle();

    if (dateRuleError) {
        logWarn('StaffShiftOpen', 'Cannot load staff_schedule_rules', dateRuleError);
    }

    const expectedStartFromDateRule = parseExpectedStart(ymd, dateRule?.intervals, timezone);
    if (dateRule?.is_active && expectedStartFromDateRule) {
        return expectedStartFromDateRule;
    }

    const weeklyDay = new Date(ymd + 'T12:00:00Z').getUTCDay();
    const { data: workingHoursRow, error: workingHoursError } = await supabase
        .from('working_hours')
        .select('intervals')
        .eq('biz_id', bizId)
        .eq('staff_id', staffId)
        .eq('day_of_week', weeklyDay)
        .maybeSingle();

    if (workingHoursError) {
        logWarn('StaffShiftOpen', 'Cannot load working_hours', workingHoursError);
    }

    return parseExpectedStart(ymd, workingHoursRow?.intervals, timezone);
}

function parseExpectedStart(ymd: string, rawIntervals: unknown, timezone: string): Date | null {
    try {
        const intervals = (rawIntervals ?? []) as { start: string; end: string }[];
        if (!Array.isArray(intervals) || intervals.length === 0) {
            return null;
        }

        const firstInterval = [...intervals].sort((left, right) =>
            (left.start ?? '').localeCompare(right.start ?? '')
        )[0];

        return firstInterval?.start ? dateAtTz(ymd, firstInterval.start, timezone) : null;
    } catch (error) {
        logWarn('StaffShiftOpen', 'Failed to parse schedule intervals', error);
        return null;
    }
}
