import { resolveBusinessTimeZone } from '@shared-client/timezone';
import { formatInTimeZone } from 'date-fns-tz';

import { explicitSchedulingEnabled } from './config';
import { blockingFromError, bookingConflictResponse } from './conflictBookings';
import { validDate } from './model';

import { createErrorResponse, createSuccessResponse, featureDisabledResponse, handleApiError } from '@/lib/apiErrorHandler';
import { BizAccessError, getBizContextForManagers } from '@/lib/authBiz';
import { dayOffPicksEnabled } from '@/lib/dayOff/dayOffConfig';
import { mapAbsenceResult, mapReleaseResult } from '@/lib/dayOff/dayOffMappers';
import { ABSENCE_BOOKING_CONFLICT_MESSAGE, callDayOff, type DayOffDb } from '@/lib/dayOff/dayOffService';
import { scheduleDayOffNotifications } from '@/lib/notifications/dayOffNotificationOutbox';
import { getServiceClient } from '@/lib/supabaseService';

type Service = ReturnType<typeof getServiceClient>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The columns of a time-off item; `kind` exists once the day-off migration is applied (DAY_OFF_PICKS_ENABLED). */
const ITEM_COLUMNS = 'id,date_from,date_to,reason,created_at,cancelled_at';
const ITEM_COLUMNS_WITH_KIND = `${ITEM_COLUMNS},kind`;

export type TimeOffKind = 'absence' | 'day_off';

/**
 * A time-off item of the manager API: every row carries `kind` (day-off CONTRACT §4, §6). `ended_early`: the rest of an
 * absence that «Выйти раньше» ended yesterday (20261231340100); its cancelled original is not listed.
 */
export type TimeOffItem = {
    id: string; date_from: string; date_to: string; reason: string | null; created_at: string; cancelled_at: string | null;
    kind: TimeOffKind; ended_early?: true;
};

/** Adds `kind` to a row read before the day-off feature (every such row is an absence). */
export function withTimeOffKind<T extends Record<string, unknown>>(row: T): T & { kind: TimeOffKind } {
    return { ...row, kind: row.kind === 'day_off' ? 'day_off' : 'absence' };
}

/**
 * Manager absences of one master: GET (list), POST (vacation / sick day / other), PATCH (cancel).
 * With the day-off picks on (DAY_OFF_PICKS_ENABLED), POST goes through create_staff_absence (the group
 * rule: 409 day_off_occupied / day_off_overlap, confirmOverRule) and PATCH of a picked day off goes
 * through release_day_off, so old app builds keep working (R4). Off: the queries of before the feature;
 * items only gain kind 'absence'.
 * PATCH `{id, endEarly: true}` is «Выйти раньше» (20261231340100): an absence that has started ends yesterday and the master
 * works from today; one that starts today is cancelled whole. end_staff_absence_early checks the rights again and keeps both rows.
 * `closeWithBookings: true` in POST is «Закрыть и решить позже»: the days close although clients are booked, the
 * bookings stay and are listed by GET /api/bookings/to-decide. Only create_staff_absence can do it (20261231280000), so it
 * is called with the flag off too. Without it the bookings refuse the absence, as old app builds expect.
 */
export async function staffTimeOffHttp(request: Request, staffId: string) {
    if (!explicitSchedulingEnabled()) return featureDisabledResponse('Новая модель расписаний ещё не включена.');
    try {
        if (!uuid.test(staffId)) return createErrorResponse('not_found', 'Сотрудник не найден.', undefined, 404);
        const context = await getBizContextForManagers();
        const service = getServiceClient();
        const dayOff = dayOffPicksEnabled();
        const columns = dayOff ? ITEM_COLUMNS_WITH_KIND : ITEM_COLUMNS;
        const { data: staff, error: staffError } = await service.from('staff').select('id')
            .eq('id', staffId).eq('biz_id', context.bizId).eq('is_active', true).maybeSingle();
        if (staffError) throw staffError;
        if (!staff) return createErrorResponse('not_found', 'Сотрудник не найден.', undefined, 404);
        const { data: business, error: businessError } = await service.from('businesses').select('tz')
            .eq('id', context.bizId).single();
        if (businessError) throw businessError;
        const zone = resolveBusinessTimeZone(business?.tz);
        const today = formatInTimeZone(new Date(), zone, 'yyyy-MM-dd');

        if (request.method === 'GET') {
            const { data, error } = await service.from('staff_time_off')
                .select(columns)
                .eq('staff_id', staffId).eq('biz_id', context.bizId)
                .order('date_from', { ascending: false }).limit(100);
            if (error) throw error;
            const items = await withEarlyEnds(service, context.bizId, ((data || []) as unknown as Array<Record<string, unknown>>).map(withTimeOffKind));
            return createSuccessResponse({ today, items });
        }

        const body: unknown = await request.json();
        if (!body || typeof body !== 'object') return createErrorResponse('invalid', 'Проверьте данные отсутствия.', undefined, 400);
        if (request.method === 'POST') {
            const input = body as { from?: unknown; to?: unknown; reason?: unknown; confirmOverRule?: unknown; closeWithBookings?: unknown; kind?: unknown };
            if (typeof input.from !== 'string' || typeof input.to !== 'string' ||
                !validDate(input.from) || !validDate(input.to) || input.from < today || input.to < input.from ||
                (Date.parse(input.to) - Date.parse(input.from)) / 86400000 > 365 ||
                (input.closeWithBookings != null && typeof input.closeWithBookings !== 'boolean') ||
                (input.reason != null && (typeof input.reason !== 'string' || input.reason.length > 240)) ||
                (dayOff && ('kind' in input || (input.confirmOverRule != null && typeof input.confirmOverRule !== 'boolean')))) {
                return createErrorResponse('invalid', 'Проверьте даты и комментарий (не более 240 символов).', undefined, 400);
            }
            const reason = typeof input.reason === 'string' ? input.reason.trim() || null : null;
            const closeWithBookings = input.closeWithBookings === true;
            if (dayOff || closeWithBookings) {
                const db = service as unknown as DayOffDb;
                const result = await callDayOff(db, 'create_staff_absence', {
                    p_actor: context.userId, p_biz: context.bizId, p_staff: staffId, p_from: input.from, p_to: input.to,
                    p_reason: reason, p_confirm_over_rule: input.confirmOverRule === true,
                    // Sent only when asked for: everything else works on a database before 20261231280000 too.
                    ...(closeWithBookings ? { p_close_with_bookings: true } : {}),
                }, { scope: 'StaffTimeOff', timeZone: async () => zone, absence: { actorId: context.userId, bizId: context.bizId } }, mapAbsenceResult);
                if (!result.ok) return result.response;
                // «График изменён» to the master (queued by the trigger of 20261231360000).
                scheduleDayOffNotifications();
                return createSuccessResponse(result.data);
            }
            const { data, error } = await service.from('staff_time_off').insert({
                staff_id: staffId, biz_id: context.bizId, date_from: input.from, date_to: input.to,
                reason, created_by: context.userId,
            }).select(ITEM_COLUMNS).single();
            if (error?.message.includes('SCHEDULE_BOOKING_CONFLICT')) {
                return await bookingConflictResponse('conflict', ABSENCE_BOOKING_CONFLICT_MESSAGE, { actorId: context.userId, bizId: context.bizId, blocking: blockingFromError(error) });
            }
            if (error) throw error;
            scheduleDayOffNotifications();
            return createSuccessResponse({ ...withTimeOffKind(data as Record<string, unknown>), overRuleDays: [] });
        }

        if (request.method === 'PATCH') {
            const input = body as { id?: unknown; endEarly?: unknown };
            if (typeof input.id !== 'string' || !uuid.test(input.id)) return createErrorResponse('invalid', 'Не указано отсутствие.', undefined, 400);
            if (input.endEarly != null && typeof input.endEarly !== 'boolean') return createErrorResponse('invalid', 'Проверьте данные отсутствия.', undefined, 400);
            const { data: existingRow, error: existingError } = await service.from('staff_time_off')
                .select(dayOff ? 'id,date_from,cancelled_at,kind' : 'id,date_from,cancelled_at').eq('id', input.id).eq('staff_id', staffId)
                .eq('biz_id', context.bizId).maybeSingle();
            if (existingError) throw existingError;
            const existing = existingRow as unknown as { id: string; date_from: string; cancelled_at: string | null; kind?: string } | null;
            if (!existing) return createErrorResponse('not_found', 'Отсутствие не найдено.', undefined, 404);
            if (existing.cancelled_at) return createErrorResponse('conflict', 'Отсутствие уже отменено. Обновите страницу.', undefined, 409);
            if (input.endEarly === true) {
                if (existing.kind === 'day_off') return createErrorResponse('invalid', 'Проверьте данные отсутствия.', undefined, 400);
                if (existing.date_from > today) return createErrorResponse('invalid', 'Отсутствие ещё не началось: его можно отменить.', undefined, 400);
                return await endAbsenceEarly(service, context, staffId, existing.id);
            }
            if (existing.date_from < today) return createErrorResponse('invalid', 'Отсутствие уже началось. Если мастер вернулся раньше, нажмите «Выйти раньше».', undefined, 400);
            if (dayOff && existing.kind === 'day_off') {
                const released = await releasePickedDayOff(service, context, existing.id, zone);
                if (released) return released;
            }
            const { data, error } = await service.from('staff_time_off')
                .update({ cancelled_at: new Date().toISOString(), cancelled_by: context.userId })
                .eq('id', input.id).eq('staff_id', staffId).eq('biz_id', context.bizId)
                .is('cancelled_at', null)
                .select(columns).maybeSingle();
            if (error) throw error;
            if (!data) return createErrorResponse('conflict', 'Отсутствие уже изменено. Обновите страницу.', undefined, 409);
            scheduleDayOffNotifications();
            return createSuccessResponse(withTimeOffKind(data as unknown as Record<string, unknown>));
        }
        return createErrorResponse('invalid', 'Метод не поддерживается.', undefined, 405);
    } catch (error) {
        if (error instanceof BizAccessError) return createErrorResponse(
            error.code === 'NOT_AUTHENTICATED' ? 'auth' : 'forbidden',
            error.code === 'NOT_AUTHENTICATED' ? 'Войдите в аккаунт.' : 'Нет доступа к управлению сотрудником.',
            undefined, error.code === 'NOT_AUTHENTICATED' ? 401 : 403);
        const message = error instanceof Error ? error.message : (error as { message?: string })?.message || '';
        if (/\bABSENCE_OVER\b/.test(message)) return createErrorResponse('invalid', 'Отсутствие уже закончилось. Обновите страницу.', undefined, 400);
        if (/\bABSENCE_(CHANGED|NOT_FOUND)\b/.test(message)) return createErrorResponse('conflict', 'Отсутствие уже изменено. Обновите страницу.', undefined, 409);
        if (/\bSCHEDULE_FORBIDDEN\b/.test(message)) return createErrorResponse('forbidden', 'Нет доступа к управлению сотрудником.', undefined, 403);
        if (message.includes('SCHEDULE_ABSENCE_OVERLAP')) return createErrorResponse('conflict', 'На эти даты уже назначено отсутствие.', undefined, 409);
        if (message.includes('SCHEDULE_INVALID')) return createErrorResponse('invalid', 'Не удалось изменить отсутствие. Обновите страницу.', undefined, 400);
        return handleApiError(error, 'StaffTimeOff', 'Не удалось изменить отсутствие. Изменения не применены.');
    }
}

/**
 * «Выйти раньше»: end_staff_absence_early (20261231340100) cancels the absence and makes it again through yesterday. The answer is
 * the rest (`ended_early: true`), or the cancelled row when the absence began today, plus `works_from`. A refusal of the
 * database (rights, a changed or finished absence) reaches the catch of staffTimeOffHttp. The master gets «График изменён» (20261231360000).
 */
async function endAbsenceEarly(service: Service, context: { userId: string; bizId: string }, staffId: string, timeOffId: string) {
    const { data, error } = await service.rpc('end_staff_absence_early', { p_actor: context.userId, p_biz: context.bizId, p_staff: staffId, p_time_off: timeOffId });
    if (error?.message.includes('SCHEDULE_BOOKING_CONFLICT')) {
        return await bookingConflictResponse('conflict', ABSENCE_BOOKING_CONFLICT_MESSAGE, { actorId: context.userId, bizId: context.bizId, blocking: blockingFromError(error) });
    }
    if (error) throw error;
    scheduleDayOffNotifications();
    const result = (data ?? {}) as { works_from?: string; remainder?: Record<string, unknown> | null };
    if (result.remainder) return createSuccessResponse({ ...withTimeOffKind(result.remainder), ended_early: true, works_from: result.works_from ?? null });
    const { data: row, error: rowError } = await service.from('staff_time_off').select(ITEM_COLUMNS)
        .eq('id', timeOffId).eq('biz_id', context.bizId).maybeSingle();
    if (rowError) throw rowError;
    return createSuccessResponse({ ...withTimeOffKind((row ?? { id: timeOffId }) as Record<string, unknown>), works_from: result.works_from ?? null });
}

/**
 * The list after «Выйти раньше»: a cancelled absence whose rest exists is left out, the rest is marked `ended_early`.
 * Read only when the list has a cancelled row. A database before 20261231340100 has no column: the list is answered as it is.
 */
async function withEarlyEnds(service: Service, bizId: string, items: Array<Record<string, unknown> & { kind: TimeOffKind }>) {
    const cancelled = items.filter((item) => item.cancelled_at).map((item) => String(item.id));
    if (!cancelled.length) return items;
    const { data, error } = await service.from('staff_time_off').select('id,ended_early_from').eq('biz_id', bizId).in('ended_early_from', cancelled);
    if (error || !Array.isArray(data)) return items;
    const links = data as Array<{ id: string; ended_early_from: string }>;
    const replaced = new Set(links.map((link) => link.ended_early_from));
    const rests = new Set(links.map((link) => link.id));
    return items.filter((item) => !replaced.has(String(item.id)))
        .map((item) => rests.has(String(item.id)) ? { ...item, ended_early: true as const } : item);
}

/**
 * R4: an old app build cancels a picked day off with PATCH; the claim is released as the manager's
 * «Снять выходной» (logged, the master and colleagues notified) and the response keeps the time-off
 * shape. null = cancel the row directly: the claim is already gone or the business turned the setting
 * off (the sync trigger then closes the claim). Any other refusal is answered as it is.
 */
async function releasePickedDayOff(service: Service, context: { userId: string; bizId: string }, timeOffId: string, zone: string) {
    const { data: claim, error: claimError } = await service.from('staff_day_off_claims').select('id')
        .eq('time_off_id', timeOffId).eq('biz_id', context.bizId).eq('status', 'active').maybeSingle();
    if (claimError) throw claimError;
    if (!claim?.id) return null;
    const result = await callDayOff(service as unknown as DayOffDb, 'release_day_off',
        { p_actor: context.userId, p_biz: context.bizId, p_claim: claim.id },
        { scope: 'StaffTimeOff', timeZone: async () => zone }, mapReleaseResult);
    if (!result.ok) {
        const answer = await result.response.clone().json().catch(() => null) as { error?: string } | null;
        if (answer?.error === 'day_off_disabled' || answer?.error === 'not_found') return null;
        return result.response;
    }
    scheduleDayOffNotifications();
    const { data, error } = await service.from('staff_time_off').select(ITEM_COLUMNS_WITH_KIND)
        .eq('id', timeOffId).eq('biz_id', context.bizId).maybeSingle();
    if (error) throw error;
    if (!data) return createErrorResponse('conflict', 'Отсутствие уже изменено. Обновите страницу.', undefined, 409);
    return createSuccessResponse(withTimeOffKind(data as unknown as Record<string, unknown>));
}
