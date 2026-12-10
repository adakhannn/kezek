import type { SupabaseClient } from '@supabase/supabase-js';

import { logError } from '@/lib/log';

/**
 * Whose discount a shift line carries (promotions fix pack R11): a discount on a line comes either from a
 * discount card (a visit package without a sale price) or from a promotion. A prepaid package has no discount
 * (it is a payment).
 */
export type DiscountSource = 'package' | 'promotion';

/** The benefit of a line's booking (visit packages fix pack, 20261227090000): what the line label says. */
export type BenefitKind = 'prepaid' | 'discount_card' | 'promotion';

export type LineBenefit = {
    kind: BenefitKind;
    /** Plan name (as sold) or promotion title, ru; the ky/en names when known. */
    name: string | null;
    name_ky: string | null;
    name_en: string | null;
};

type LineLike = {
    booking_id?: string | null;
    discount_amount?: number | string | null;
    package_amount?: number | string | null;
    payment_method?: string | null;
};

type BookingBenefitRow = { id: string; promotion_applied: unknown; subscription_applied: unknown };

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const record = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

function hasBenefit(line: LineLike): boolean {
    return Boolean(line.booking_id) && (Number(line.discount_amount ?? 0) > 0 || Number(line.package_amount ?? 0) > 0 || line.payment_method === 'package');
}

/** The booking's benefit from its own snapshots; a booking has at most one (a package and a promotion never stack). */
export function benefitOfBooking(row: Pick<BookingBenefitRow, 'promotion_applied' | 'subscription_applied'>): LineBenefit | null {
    const promotion = record(row.promotion_applied);
    if (promotion) {
        return { kind: 'promotion', name: text(promotion.promotion_title), name_ky: null, name_en: null };
    }
    const subscription = record(row.subscription_applied);
    if (!subscription) return null;
    const prepaid = subscription.kind === 'prepaid' || subscription.prepaid === true || subscription.prepaid === 'true';
    return {
        kind: prepaid ? 'prepaid' : 'discount_card',
        name: text(subscription.plan_name_ru) ?? text(subscription.promotion_title),
        name_ky: text(subscription.plan_name_ky),
        name_en: text(subscription.plan_name_en),
    };
}

/** booking id → benefit, for lines with a discount or a prepaid part; an unreadable booking list leaves the fields out. */
export async function readDiscountSources(client: object, bizId: string, lines: LineLike[]): Promise<Map<string, LineBenefit>> {
    const ids = [...new Set(lines.filter(hasBenefit).map((line) => line.booking_id as string))];
    const benefits = new Map<string, LineBenefit>();
    const from = (client as Partial<SupabaseClient>).from;
    if (!ids.length || typeof from !== 'function') return benefits;
    const { data, error } = await (client as SupabaseClient)
        .from('bookings')
        .select('id, promotion_applied, subscription_applied')
        .eq('biz_id', bizId)
        .in('id', ids);
    if (error || !Array.isArray(data)) {
        if (error) logError('DiscountSource', 'Failed to read booking benefits', error);
        return benefits;
    }
    for (const row of data as BookingBenefitRow[]) {
        const benefit = benefitOfBooking(row);
        if (benefit) benefits.set(row.id, benefit);
    }
    return benefits;
}

export type LineBenefitFields = {
    discount_source?: DiscountSource;
    benefit_kind?: BenefitKind;
    benefit_name?: string | null;
    benefit_name_ky?: string | null;
    benefit_name_en?: string | null;
    package_amount: number;
};

/**
 * Adds the benefit fields to lines whose booking was read: discount_source on discounted lines (R11, 'package' is a
 * discount card), benefit_kind / benefit_name* for the label, package_amount (the prepaid part, 0 otherwise).
 */
export function withDiscountSource<T extends LineLike>(lines: T[], benefits: Map<string, LineBenefit>): (T & LineBenefitFields)[] {
    return lines.map((line) => {
        const packageAmount = Number(line.package_amount ?? 0) || 0;
        const benefit = hasBenefit(line) && line.booking_id ? benefits.get(line.booking_id) : undefined;
        if (!benefit) return { ...line, package_amount: packageAmount };
        const discounted = Number(line.discount_amount ?? 0) > 0;
        return {
            ...line,
            package_amount: packageAmount,
            ...(discounted && benefit.kind !== 'prepaid' ? { discount_source: benefit.kind === 'promotion' ? 'promotion' as const : 'package' as const } : {}),
            benefit_kind: benefit.kind,
            benefit_name: benefit.name,
            benefit_name_ky: benefit.name_ky,
            benefit_name_en: benefit.name_en,
        };
    });
}
