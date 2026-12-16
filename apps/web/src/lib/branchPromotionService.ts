import { businessLocalDate } from '@shared-client/promotions';
import type { SupabaseClient } from '@supabase/supabase-js';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { DATABASE_FAILURE_MESSAGES, reportDatabaseError } from '@/lib/apiErrorHandler';
import { promotionUpdateNeedsPlan, validatePromotionWrite, type PromotionRowLike } from '@/lib/branchPromotionValidation';
import { sectionOffFailure, type SectionOffFailure } from '@/lib/sections/sectionOff';

type Failure = {
    ok: false;
    status: 400 | 404 | 500;
    error: 'validation' | 'not_found' | 'internal';
    message: string;
    details?: { field: string; code?: string };
} | SectionOffFailure;

type Success<T> = {
    ok: true;
    payload?: T;
};

/** The plan gate's own answer (403 plan_feature_required), returned as is by the HTTP layer. */
export type PlanDenied<R> = { ok: false; denied: R };

export async function updateBranchPromotion<R>({
    admin,
    branchId,
    promotionId,
    bizId,
    body,
    planDenial,
}: {
    admin: SupabaseClient;
    branchId: string;
    promotionId: string;
    bizId: string;
    body: unknown;
    /** R8: called only when the update switches the promotion on, changes its type or params, or revives it by dates (N10). */
    planDenial?: () => Promise<R | null>;
}): Promise<Failure | PlanDenied<R> | Success<{ promotion: Record<string, unknown> }>> {
    const { data: promotion, error: promotionError } = await admin
        .from('branch_promotions')
        .select('id, branch_id, biz_id, promotion_type, params, is_active, valid_from, valid_to, businesses(tz)')
        .eq('id', promotionId)
        .eq('branch_id', branchId)
        .eq('biz_id', bizId)
        .maybeSingle();

    if (promotionError) {
        return {
            ok: false, status: 500, error: 'internal',
            message: reportDatabaseError('BranchPromotion', promotionError, DATABASE_FAILURE_MESSAGES.load),
        };
    }
    if (!promotion) {
        return { ok: false, status: 404, error: 'not_found', message: serverBookingRu['server.booking.promotionNotFoundOrForbidden'] };
    }

    const current = promotion as PromotionRowLike;
    const validation = validatePromotionWrite(body, current);
    if (!validation.ok) return validation;
    const { write } = validation;

    // N10: dates are compared with the business-local today, as the database compares them.
    const businessTz = (promotion as { businesses?: { tz?: string | null } | null }).businesses?.tz ?? null;
    if (planDenial && promotionUpdateNeedsPlan(write, current, businessLocalDate(businessTz))) {
        const denied = await planDenial();
        if (denied) return { ok: false, denied };
    }

    const { data: updatedPromotion, error: updateError } = await admin
        .from('branch_promotions')
        .update(write)
        .eq('id', promotionId)
        .eq('biz_id', bizId)
        .select('*')
        .single();

    if (updateError) {
        const off = sectionOffFailure(updateError, 'promotions');
        if (off) return off;
        return {
            ok: false,
            status: 500,
            error: 'internal',
            message: reportDatabaseError('BranchPromotion', updateError, DATABASE_FAILURE_MESSAGES.save),
        };
    }

    return {
        ok: true,
        payload: {
            promotion: updatedPromotion,
        },
    };
}

export async function deleteBranchPromotion({
    admin,
    branchId,
    promotionId,
    bizId,
}: {
    admin: SupabaseClient;
    branchId: string;
    promotionId: string;
    bizId: string;
}): Promise<Failure | Success<{ archived: true } | undefined>> {
    const { data: promotion, error: promotionError } = await admin
        .from('branch_promotions')
        .select('id, branch_id, biz_id')
        .eq('id', promotionId)
        .eq('branch_id', branchId)
        .eq('biz_id', bizId)
        .maybeSingle();

    if (promotionError || !promotion) {
        return {
            ok: false,
            status: 404,
            error: 'not_found',
            message: serverBookingRu['server.booking.promotionNotFoundOrForbidden'],
        };
    }

    const { error: deleteError } = await admin
        .from('branch_promotions')
        .delete()
        .eq('id', promotionId)
        .eq('branch_id', branchId)
        .eq('biz_id', bizId);

    // A promotion that clients already used keeps its usage history (DB-14): switch it off instead.
    if (deleteError?.code === '23503') {
        const { error: archiveError } = await admin
            .from('branch_promotions')
            .update({ is_active: false })
            .eq('id', promotionId)
            .eq('branch_id', branchId)
            .eq('biz_id', bizId);
        if (archiveError) {
            return { ok: false, status: 500, error: 'internal', message: serverBookingRu['server.booking.promotionSwitchOffFailed'] };
        }
        return { ok: true, payload: { archived: true } };
    }

    if (deleteError) {
        return {
            ok: false,
            status: 500,
            error: 'internal',
            message: reportDatabaseError('BranchPromotion', deleteError, DATABASE_FAILURE_MESSAGES.delete),
        };
    }

    return {
        ok: true,
    };
}
