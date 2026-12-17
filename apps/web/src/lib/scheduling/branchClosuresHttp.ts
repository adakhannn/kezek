import { CLOSURE_NOTE_MAX, type BranchClosure } from '@shared-client/branchClosures';

import { isMissingFunction } from './branchClosuresPublic';
import { explicitSchedulingEnabled } from './config';
import { blockingFromError, bookingConflictResponse } from './conflictBookings';
import { validDate } from './model';

import { serverBusinessRu } from '@/app/_components/i18n/dictionaries/serverBusiness.ru';
import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { createErrorResponse, createSuccessResponse, featureDisabledResponse, handleApiError } from '@/lib/apiErrorHandler';
import { BizAccessError, getBizContextForManagers } from '@/lib/authBiz';
import { getServiceClient } from '@/lib/supabaseService';
import { nullableArg } from '@/lib/supabaseTypes';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The most branches or closures of one request. */
const IDS_MAX = 200;

const text = serverStaffRu;

const isIdList = (value: unknown): value is string[] =>
    Array.isArray(value) && value.length > 0 && value.length <= IDS_MAX && value.every((id) => typeof id === 'string' && UUID.test(id));

type ClosureRow = { id: string; branch_id: string; branch_name: string; date_from: string; date_to: string; note: string | null };

const toClosure = (row: ClosureRow): BranchClosure =>
    ({ id: row.id, branchId: row.branch_id, branchName: row.branch_name, from: row.date_from, to: row.date_to, note: row.note });

function refusal(error: unknown) {
    if (error instanceof BizAccessError) {
        const guest = error.code === 'NOT_AUTHENTICATED';
        return createErrorResponse(guest ? 'auth' : 'forbidden', guest ? serverBusinessRu['server.business.signInRequired'] : text['server.staff.closureForbidden'], undefined, guest ? 401 : 403);
    }
    const message = error instanceof Error ? error.message : (error as { message?: string } | null)?.message ?? '';
    if (message.includes('SCHEDULE_FORBIDDEN')) return createErrorResponse('forbidden', text['server.staff.closureForbidden'], undefined, 403);
    if (message.includes('BRANCH_ALREADY_CLOSED')) return createErrorResponse('already_closed', text['server.staff.closureAlready'], undefined, 409);
    if (message.includes('BRANCH_CLOSURE_NOT_FOUND')) return createErrorResponse('not_found', text['server.staff.closureNotFound'], undefined, 404);
    if (message.includes('SCHEDULE_INVALID_BRANCH')) return createErrorResponse('invalid', text['server.staff.closureBranch'], undefined, 400);
    if (message.includes('SCHEDULE_INVALID')) return createErrorResponse('invalid', text['server.staff.closureInvalid'], undefined, 400);
    return null;
}

/**
 * /api/branches/closures: the dates branches are closed for (docs/EXPLICIT_STAFF_SCHEDULES.md, «Закрыть филиал»). The business comes from the
 * signed-in manager, never from the request; the database checks the person again and takes the locks.
 *   GET   {available, today, items}: the current and coming closures; `available: false` on a database before 20261231310000.
 *   POST  {branchIds: uuid[] | 'all', from, to, note?, closeWithBookings?} → {ids, openBookings}; bookings on these days answer 409 with the list.
 *   PATCH {ids} → {opened}: opens the branches again from today.
 */
export async function runBranchClosuresHttp(request: Request) {
    if (!explicitSchedulingEnabled()) return featureDisabledResponse(text['server.staff.schedulingDisabled']);
    try {
        const { userId, bizId } = await getBizContextForManagers();
        const service = getServiceClient();

        if (request.method === 'GET') {
            const { data, error } = await service.rpc('branch_closures_for_manager', { p_actor: userId, p_biz: bizId });
            if (error && isMissingFunction(error)) return createSuccessResponse({ available: false, today: null, items: [] });
            if (error) throw error;
            const answer = data as unknown as { today: string; items: ClosureRow[] };
            return createSuccessResponse({ available: true, today: answer.today, items: answer.items.map(toClosure) });
        }

        const body = await request.json().catch(() => null) as Record<string, unknown> | null;
        if (!body || typeof body !== 'object') return createErrorResponse('invalid', text['server.staff.closureInvalid'], undefined, 400);

        if (request.method === 'PATCH') {
            if (!isIdList(body.ids)) return createErrorResponse('invalid', text['server.staff.closureNotFound'], undefined, 400);
            const { data, error } = await service.rpc('open_branch_closures', { p_actor: userId, p_biz: bizId, p_ids: body.ids });
            if (error) throw error;
            return createSuccessResponse({ opened: (data as { opened: number }).opened });
        }

        const { branchIds, from, to, note, closeWithBookings } = body;
        if ((branchIds !== 'all' && !isIdList(branchIds)) || typeof from !== 'string' || typeof to !== 'string' || !validDate(from) || !validDate(to) || to < from
            || (note != null && (typeof note !== 'string' || note.trim().length > CLOSURE_NOTE_MAX))
            || (closeWithBookings != null && typeof closeWithBookings !== 'boolean')) {
            return createErrorResponse('invalid', text['server.staff.closureInvalid'], undefined, 400);
        }
        const { data, error } = await service.rpc('close_branches', {
            p_actor: userId, p_biz: bizId, p_branches: nullableArg(branchIds === 'all' ? null : [...new Set(branchIds as string[])]), p_from: from, p_to: to,
            p_note: nullableArg(typeof note === 'string' ? note.trim() || null : null), p_close_with_bookings: closeWithBookings === true,
        });
        if (error?.message.includes('SCHEDULE_BOOKING_CONFLICT')) {
            return await bookingConflictResponse('conflict', text['server.staff.closureBookings'], { actorId: userId, bizId, blocking: blockingFromError(error) });
        }
        if (error) throw error;
        const answer = data as { ids: string[]; open_bookings: number };
        return createSuccessResponse({ ids: answer.ids, openBookings: answer.open_bookings });
    } catch (error) {
        if (isMissingFunction(error)) return featureDisabledResponse(text['server.staff.closureUnavailable']);
        return refusal(error) ?? handleApiError(error, 'BranchClosures', text['server.staff.closureFailed']);
    }
}
