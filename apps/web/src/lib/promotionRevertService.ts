/**
 * Undo of a wrongly applied promotion (promotions fix pack R7, migration 20261226090400): a manager of the
 * business gives a reason; public.revert_promotion_use restores the visit's price on the open shift line,
 * removes the usage (kept in promotion_use_reverts with the reason) and recomputes the shift. A visit counted
 * by a closed shift is refused: the finance reopen flow comes first. The SQL checks the actor and business
 * again; its errors become fixed localized messages, the database text is only logged.
 */
import { NextResponse } from 'next/server';

import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { readPromotionBody } from '@/lib/branchPromotionsHttpService';
import { logError } from '@/lib/log';
import { getRouteParamUuid } from '@/lib/routeParams';
import { isConflictSqlState } from '@/lib/sqlConflict';
import type { DbRpcClient } from '@/lib/supabaseTypes';
import { withManagerContext } from '@/lib/withManagerContext';

export type RevertedPromotion = { bookingId: string; restoredAmount: number; shiftId: string | null };

type Failure = { status: 400 | 403 | 404 | 409 | 500; error: 'validation' | 'forbidden' | 'not_found' | 'conflict' | 'internal'; message: string; code?: string };
type Result<T> = { ok: true; data: T } | ({ ok: false } & Failure);

export function mapPromotionRevertError(error: { code?: string; message?: string } | null): Failure {
    const message = error?.message ?? '';
    if (message.includes('PROMOTION_REVERT_REASON_REQUIRED')) {
        return { status: 400, error: 'validation', message: serverStaffRu['server.staff.promotionRevertReasonRequired'], code: 'promotion_revert_reason_required' };
    }
    if (message.includes('PROMOTION_REVERT_SHIFT_CLOSED')) {
        return { status: 400, error: 'validation', message: serverStaffRu['server.staff.promotionRevertShiftClosed'], code: 'promotion_revert_shift_closed' };
    }
    if (message.includes('PROMOTION_NOT_APPLIED')) {
        return { status: 404, error: 'not_found', message: serverStaffRu['server.staff.promotionNotApplied'], code: 'promotion_not_applied' };
    }
    // A deadlock, a serialization failure or a lock wait against a save or close of the same shift: nothing
    // changed, the same request can simply be sent again (20261226090500 also takes the save/close lock order).
    if (error?.code === '40P01' || isConflictSqlState(error?.code) || error?.code === '55P03') {
        return { status: 409, error: 'conflict', message: serverStaffRu['server.staff.promotionRevertRetry'], code: 'promotion_revert_retry' };
    }
    if (error?.code === '42501' || message.includes('FINANCE_FORBIDDEN')) {
        return { status: 403, error: 'forbidden', message: serverStaffRu['server.staff.promotionRevertForbidden'] };
    }
    return { status: 500, error: 'internal', message: serverStaffRu['server.staff.promotionRevertFailed'] };
}

export async function revertPromotionUse(client: DbRpcClient, input: {
    bizId: string; actorId: string; bookingId: string; reason: string;
}): Promise<Result<RevertedPromotion>> {
    const reason = input.reason.trim();
    if (reason.length < 3 || reason.length > 500) {
        return { ok: false, ...mapPromotionRevertError({ message: 'PROMOTION_REVERT_REASON_REQUIRED' }) };
    }
    const { data, error } = await client.rpc('revert_promotion_use', {
        p_biz_id: input.bizId, p_actor_id: input.actorId, p_booking_id: input.bookingId, p_reason: reason,
    });
    if (error) {
        const failure = mapPromotionRevertError(error);
        if (failure.status === 500) logError('PromotionRevert', 'revert_promotion_use failed', error);
        return { ok: false, ...failure };
    }
    const result = data as RevertedPromotion | null;
    if (!result || typeof result.bookingId !== 'string') {
        logError('PromotionRevert', 'revert_promotion_use returned an unexpected shape', { type: typeof data });
        return { ok: false, status: 500, error: 'internal', message: serverStaffRu['server.staff.promotionRevertFailed'] };
    }
    return { ok: true, data: { bookingId: result.bookingId, restoredAmount: Number(result.restoredAmount), shiftId: result.shiftId ?? null } };
}

/** POST /api/dashboard/bookings/[id]/promotion/revert { reason }: managers of the current business. */
export async function runRevertPromotionUseHttp(req: Request, context: unknown): Promise<NextResponse> {
    const bookingId = await getRouteParamUuid(context, 'id');
    return withManagerContext(req, 'PromotionRevert', async ({ admin, bizId, userId }) => {
        const parsed = await readPromotionBody(req);
        if (!parsed.ok) return parsed.response;
        const reason = parsed.body && typeof parsed.body === 'object' ? (parsed.body as { reason?: unknown }).reason : undefined;
        const result = await revertPromotionUse(admin, {
            bizId, actorId: userId, bookingId, reason: typeof reason === 'string' ? reason : '',
        });
        if (!result.ok) {
            return createErrorResponse(result.error, result.message, result.code ? { code: result.code } : undefined, result.status);
        }
        return createSuccessResponse(result.data);
    });
}
