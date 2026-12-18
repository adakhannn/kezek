import { resolveBusinessTimeZone } from '@shared-client/timezone';
import { formatInTimeZone } from 'date-fns-tz';

import { explicitSchedulingEnabled } from './config';
import { blockingFromResult, bookingConflictResponse } from './conflictBookings';
import { validDate, validatePublishSchedule, winningWeeks, type PlannedWeek, type ScheduleSnapshot, type WeekPlan } from './model';

import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { createErrorResponse, createSuccessResponse, featureDisabledResponse, handleApiError } from '@/lib/apiErrorHandler';
import { getBizContextForManagers, getStaffContextForRequest } from '@/lib/authBiz';
import { dayOffPicksEnabled } from '@/lib/dayOff/dayOffConfig';
import { logError } from '@/lib/log';
import { scheduleDayOffNotifications } from '@/lib/notifications/dayOffNotificationOutbox';
import { getServiceClient } from '@/lib/supabaseService';

const messages: Record<string, string> = {
    SCHEDULE_INVALID: 'Проверьте даты, рабочие интервалы и перерывы. Интервалы должны идти по порядку и не пересекаться.',
    SCHEDULE_INVALID_BRANCH: 'Выбранный филиал недоступен.',
    SCHEDULE_OUTSIDE_BRANCH_HOURS: 'Рабочие интервалы выходят за часы филиала либо часы филиала не настроены.',
    SCHEDULE_STALE: 'График уже изменён. Обновите данные перед сохранением.',
    SCHEDULE_FORBIDDEN: 'Недостаточно прав для изменения графика.',
    SCHEDULE_NOT_FOUND: 'Сотрудник не найден или неактивен.',
    SCHEDULE_WEEK_REQUIRED: 'Сначала задайте обычный график, который действует на эту дату.',
};

export async function readSchedule(staffId: string, bizId: string, from: string, to: string): Promise<ScheduleSnapshot> {
    if (!validDate(from) || !validDate(to)) throw new Error('SCHEDULE_INVALID');
    const { data, error } = await getServiceClient().rpc('read_staff_schedule', {
        p_staff: staffId, p_biz: bizId, p_from: from, p_to: to,
    });
    if (error) throw error;
    return data as ScheduleSnapshot;
}

type TimeOffKind = 'absence' | 'day_off';

/**
 * Says which closed days are a day off and which an absence. Returns null when it could not be read:
 * the schedule itself is still right, the screens then say «Не работает».
 */
async function readTimeOffKinds(staffId: string, bizId: string, from: string, to: string): Promise<((date: string) => TimeOffKind) | null> {
    // The kind column exists once the day-off migration is applied; before it every row is an absence.
    if (!dayOffPicksEnabled()) return () => 'absence';
    const { data, error } = await getServiceClient().from('staff_time_off').select('date_from,date_to,kind')
        .eq('staff_id', staffId).eq('biz_id', bizId).is('cancelled_at', null)
        .lte('date_from', to).gte('date_to', from);
    if (error) {
        logError('ExplicitSchedule', 'Failed to read time-off kinds', { staffId, error });
        return null;
    }
    const rows = (data ?? []) as unknown as { date_from: string; date_to: string; kind: string | null }[];
    return date => {
        const covering = rows.filter(row => row.date_from <= date && date <= row.date_to);
        return covering.length > 0 && covering.every(row => row.kind === 'day_off') ? 'day_off' : 'absence';
    };
}

async function withTimeOffKinds(snapshot: ScheduleSnapshot, staffId: string, bizId: string): Promise<ScheduleSnapshot> {
    const closed = (snapshot.days ?? []).filter(day => day.source === 'absence');
    if (!closed.length) return snapshot;
    const kindOf = await readTimeOffKinds(staffId, bizId, closed[0].date, closed[closed.length - 1].date);
    if (!kindOf) return snapshot;
    return { ...snapshot, days: snapshot.days.map(day => day.source === 'absence' ? { ...day, time_off_kind: kindOf(day.date) } : day) };
}

/**
 * Regular weeks that start after `date` and take over on their date, the soonest first (winningWeeks: the last save wins,
 * 20261231340000). All weeks are read: one saved later with an earlier start overrides a planned one.
 */
async function readPlannedWeeks(staffId: string, bizId: string, date: string): Promise<PlannedWeek[]> {
    const { data, error } = await getServiceClient().from('staff_schedule_versions').select('effective_from,branch_id,days,revision,cycle_length')
        .eq('staff_id', staffId).eq('biz_id', bizId).eq('kind', 'week')
        .order('revision', { ascending: false }).limit(500);
    if (error) throw error;
    const rows = (data ?? []) as unknown as { effective_from: string; branch_id: string; days: WeekPlan; revision: number; cycle_length: number | null }[];
    return winningWeeks(rows, date).planned.map((row) => ({
        from: row.effective_from, branchId: row.branch_id, days: row.days,
        // 20261231350000: a shift cycle, days '1'..'N' counted from `from`.
        ...(row.cycle_length ? { cycleLength: row.cycle_length } : {}),
    }));
}

export async function scheduleHttp(request: Request, staffId?: string) {
    if (!explicitSchedulingEnabled()) return featureDisabledResponse('Новая модель расписаний ещё не включена.');
    try {
        // The employee's own schedule: the website's cookie or the app's Bearer token, the card named
        // by X-Kezek-Staff-Id or remembered (S3). Managers act through their cookie business context.
        const context = staffId ? await getBizContextForManagers() : await getStaffContextForRequest(request, 'ExplicitSchedule');
        const selectedStaff = staffId ?? ('staffId' in context ? context.staffId : '');
        if (!selectedStaff || !/^[0-9a-f-]{36}$/i.test(selectedStaff)) throw new Error('SCHEDULE_NOT_FOUND');
        if (request.method === 'GET') {
            const params = new URL(request.url).searchParams;
            if (params.has('draftKind')) {
                if (!staffId) return createErrorResponse('forbidden', 'Черновик доступен руководителю.', undefined, 403);
                const kind = params.get('draftKind'), date = params.get('draftDate') || '';
                if (!['week', 'day'].includes(kind || '') || !validDate(date)) throw new Error('SCHEDULE_INVALID');
                const { data, error } = await getServiceClient().rpc('read_staff_schedule_draft', {
                    p_staff: selectedStaff, p_biz: context.bizId, p_kind: kind as string, p_day: date,
                });
                if (error) throw error;
                const draft = data as unknown as Record<string, unknown>;
                if (kind === 'week') {
                    const planned = await readPlannedWeeks(selectedStaff, context.bizId, date);
                    // Forms that know shift cycles ask with cycles=1. An older app would read a cycle's days as weekdays and could
                    // save them back as a week: it is told to use the website or the new version instead.
                    if (params.get('cycles') !== '1' && (draft?.cycleLength || planned.some((week) => week.cycleLength))) {
                        return createErrorResponse('SCHEDULE_CYCLE_UNSUPPORTED', serverStaffRu['server.staff.scheduleCycleUnsupported'], undefined, 409);
                    }
                    return createSuccessResponse({ ...draft, planned });
                }
                const kindOf = draft?.source === 'absence' ? await readTimeOffKinds(selectedStaff, context.bizId, date, date) : null;
                return createSuccessResponse(kindOf ? { ...draft, time_off_kind: kindOf(date) } : draft);
            }
            const { data: business, error } = await getServiceClient().from('businesses').select('tz').eq('id', context.bizId).single();
            if (error) throw error;
            const today = formatInTimeZone(new Date(), resolveBusinessTimeZone(business?.tz), 'yyyy-MM-dd');
            const from = params.get('from') || today;
            if (!validDate(from)) throw new Error('SCHEDULE_INVALID');
            const end = new Date(`${from}T12:00:00Z`); end.setUTCDate(end.getUTCDate() + 13);
            const snapshot = await readSchedule(selectedStaff, context.bizId, from, params.get('to') || end.toISOString().slice(0, 10));
            return createSuccessResponse(await withTimeOffKinds(snapshot, selectedStaff, context.bizId));
        }
        if (!staffId) return createErrorResponse('forbidden', 'Сотрудник не может самостоятельно публиковать график.', undefined, 403);
        const body: unknown = await request.json();
        if (body && typeof body === 'object' && 'action' in body && body.action === 'reset-day') {
            const reset = body as { from?: unknown; expectedRevision?: unknown };
            if (typeof reset.from !== 'string' || !validDate(reset.from) ||
                typeof reset.expectedRevision !== 'number' || !Number.isSafeInteger(reset.expectedRevision) || reset.expectedRevision < 0) throw new Error('SCHEDULE_INVALID');
            const { data, error } = await getServiceClient().rpc('reset_staff_schedule_day', {
                p_staff: staffId, p_biz: context.bizId, p_actor: context.userId,
                p_expected_revision: reset.expectedRevision, p_day: reset.from,
            });
            if (error) throw error;
            if (!(data as { ok?: boolean } | null)?.ok) return await bookingConflictResponse('conflict', 'Обычный график конфликтует с записями клиентов.', { actorId: context.userId, bizId: context.bizId, blocking: blockingFromResult(data) });
            // «График изменён» to the master (20261231360000 queues it in the same transaction).
            scheduleDayOffNotifications();
            return createSuccessResponse(data);
        }
        validatePublishSchedule(body);
        const { data, error } = await getServiceClient().rpc('publish_staff_schedule', {
            p_staff: staffId, p_biz: context.bizId, p_actor: context.userId,
            p_expected_revision: body.expectedRevision, p_kind: body.kind, p_from: body.from,
            p_branch: body.branchId, p_days: body.days,
            // Sent only for a cycle: a week publishes through the same call as before 20261231350000.
            ...(body.cycleLength !== undefined ? { p_cycle_length: body.cycleLength } : {}),
        });
        if (error) throw error;
        if (!(data as { ok?: boolean } | null)?.ok) return await bookingConflictResponse('conflict', 'Изменение затрагивает записи клиентов. Сначала перенесите или отмените конфликтующие записи.', { actorId: context.userId, bizId: context.bizId, blocking: blockingFromResult(data) });
        scheduleDayOffNotifications();
        return createSuccessResponse(data);
    } catch (error) {
        const message = error instanceof Error ? error.message : (error as { message?: string })?.message || '';
        const code = Object.keys(messages).find(key => message.includes(key));
        if (code) return createErrorResponse(code, messages[code], undefined,
            code === 'SCHEDULE_STALE' ? 409 : code === 'SCHEDULE_FORBIDDEN' ? 403 : code === 'SCHEDULE_NOT_FOUND' ? 404 : 400);
        return handleApiError(error, 'ExplicitSchedule', 'Не удалось загрузить или сохранить расписание. Изменения не применены.');
    }
}
