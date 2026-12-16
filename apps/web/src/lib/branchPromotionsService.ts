import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { DATABASE_FAILURE_MESSAGES, reportDatabaseError } from '@/lib/apiErrorHandler';
import { validatePromotionWrite } from '@/lib/branchPromotionValidation';
import { logWarn } from '@/lib/log';
import { sectionOffFailure, type SectionOffFailure } from '@/lib/sections/sectionOff';
import type { DbTableClient } from '@/lib/supabaseTypes';
import type { Json } from '@/types/supabase';

type Failure = {
    ok: false;
    status: 400 | 404 | 500;
    error: 'validation' | 'not_found' | 'internal';
    message: string;
    details?: { field: string; code?: string };
} | SectionOffFailure;

type Success<T> = {
    ok: true;
    payload: T;
};

async function branchOfBusiness(admin: DbTableClient, branchId: string, bizId: string): Promise<Failure | null> {
    const branchCheck = await admin
        .from('branches')
        .select('id, biz_id')
        .eq('id', branchId)
        .eq('biz_id', bizId)
        .maybeSingle();
    if (branchCheck.error) {
        return {
            ok: false, status: 500, error: 'internal',
            message: reportDatabaseError('BranchPromotions', branchCheck.error, DATABASE_FAILURE_MESSAGES.load),
        };
    }
    if (!branchCheck.data) {
        return { ok: false, status: 404, error: 'not_found', message: serverBookingRu['server.booking.promotionBranchNotFoundOrForbidden'] };
    }
    return null;
}

/**
 * Promotions stopped together with the «Акции» section and not used yet: how many future visits were booked before the stop
 * and lose the discount if the promotion is deleted (docs/BUSINESS_SECTIONS.md). A used one is never deleted, only switched
 * off, and keeps its promise: not listed. null: the count was not read. Only a hint for the question before deleting, so a
 * failure is logged and never hides the list.
 */
async function promisedBookings(
    admin: DbTableClient, branchId: string, bizId: string, promotionIds: string[],
): Promise<Map<string, number | null>> {
    const promised = new Map<string, number | null>();
    if (!promotionIds.length) return promised;
    const { data: stops, error } = await admin
        .from('promotion_section_stops')
        .select('promotion_id, stopped_at')
        .in('promotion_id', promotionIds);
    if (error) {
        logWarn('BranchPromotions', 'Stops of the promotions section were not read', { branchId, error });
        return promised;
    }
    const now = new Date().toISOString();
    await Promise.all((stops ?? []).map(async (stop: { promotion_id: string; stopped_at: string }) => {
        const { count, error: countError } = await admin
            .from('bookings')
            .select('id', { count: 'exact', head: true })
            .eq('biz_id', bizId)
            .eq('branch_id', branchId)
            .in('status', ['hold', 'confirmed'])
            .not('client_id', 'is', null)
            .gt('start_at', now)
            .lte('created_at', stop.stopped_at);
        if (countError) logWarn('BranchPromotions', 'Bookings made before the stop were not counted', { branchId, error: countError });
        promised.set(stop.promotion_id, countError ? null : count ?? 0);
    }));
    return promised;
}

export async function listBranchPromotions({
    admin,
    branchId,
    bizId,
}: {
    admin: DbTableClient;
    branchId: string;
    bizId: string;
}): Promise<Failure | Success<{ promotions: Array<Record<string, unknown>> }>> {
    const branchFailure = await branchOfBusiness(admin, branchId, bizId);
    if (branchFailure) return branchFailure;

    const { data: promotions, error: promotionsError } = await admin
        .from('branch_promotions')
        .select('*')
        .eq('branch_id', branchId)
        .eq('biz_id', bizId)
        .order('created_at', { ascending: false });

    if (promotionsError) {
        return {
            ok: false,
            status: 500,
            error: 'internal',
            message: reportDatabaseError('BranchPromotions', promotionsError, DATABASE_FAILURE_MESSAGES.load),
        };
    }

    // A failed count is an error, never a silent "used 0 times" (WEB P25).
    const counts = await Promise.all(
        (promotions || []).map((promotion: { id: string }) => admin
            .from('client_promotion_usage')
            .select('*', { count: 'exact', head: true })
            .eq('promotion_id', promotion.id)),
    );
    const failed = counts.find((result) => result?.error);
    if (failed?.error) {
        return {
            ok: false,
            status: 500,
            error: 'internal',
            message: reportDatabaseError('BranchPromotions', failed.error, DATABASE_FAILURE_MESSAGES.load),
        };
    }

    const promised = await promisedBookings(admin, branchId, bizId, (promotions || [])
        .filter((promotion: { is_active?: boolean }, index: number) => promotion.is_active === false && !counts[index]?.count)
        .map((promotion: { id: string }) => promotion.id));

    return {
        ok: true,
        payload: {
            promotions: (promotions || []).map((promotion: Record<string, unknown>, index: number) => ({
                ...promotion,
                usage_count: counts[index]?.count ?? 0,
                ...(promised.has(String(promotion.id)) ? { promised_bookings: promised.get(String(promotion.id)) } : {}),
            })),
        },
    };
}

export async function createBranchPromotion({
    admin,
    branchId,
    bizId,
    body,
}: {
    admin: DbTableClient;
    branchId: string;
    bizId: string;
    body: unknown;
}): Promise<Failure | Success<{ promotion: Record<string, unknown> }>> {
    const branchFailure = await branchOfBusiness(admin, branchId, bizId);
    if (branchFailure) return branchFailure;

    const validation = validatePromotionWrite(body, null);
    if (!validation.ok) return validation;
    const { write } = validation;

    const { data: promotion, error: insertError } = await admin
        .from('branch_promotions')
        .insert({
            branch_id: branchId,
            biz_id: bizId,
            promotion_type: write.promotion_type!,
            params: (write.params ?? {}) as NonNullable<Json>,
            title_ru: write.title_ru!,
            title_ky: write.title_ky ?? null,
            title_en: write.title_en ?? null,
            description_ru: write.description_ru ?? null,
            description_ky: write.description_ky ?? null,
            description_en: write.description_en ?? null,
            is_active: write.is_active ?? true,
            valid_from: write.valid_from ?? null,
            valid_to: write.valid_to ?? null,
        })
        .select('*')
        .single();

    if (insertError) {
        const off = sectionOffFailure(insertError, 'promotions');
        if (off) return off;
        return {
            ok: false,
            status: 500,
            error: 'internal',
            message: reportDatabaseError('BranchPromotions', insertError, DATABASE_FAILURE_MESSAGES.save),
        };
    }

    return {
        ok: true,
        payload: {
            promotion,
        },
    };
}
