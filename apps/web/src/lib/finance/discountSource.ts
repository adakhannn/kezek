import type { SupabaseClient } from '@supabase/supabase-js';

import { logError } from '@/lib/log';

/**
 * Whose discount a shift line carries (promotions fix pack R11): a discount on a line comes either from a
 * discount card (a visit package without a sale price) or from a promotion. The booking keeps the promotion
 * snapshot (`bookings.promotion_applied`), so a discounted line of a booking with a snapshot is the promotion's,
 * any other discounted line is the card's. A prepaid package has no discount (it is a payment).
 */
export type DiscountSource = 'package' | 'promotion';

type LineLike = { booking_id?: string | null; discount_amount?: number | string | null };

/** booking id → source, only for discounted lines; an unreadable booking list leaves the field out (optional). */
export async function readDiscountSources(client: object, bizId: string, lines: LineLike[]): Promise<Map<string, DiscountSource>> {
    const ids = [...new Set(lines.filter((line) => line.booking_id && Number(line.discount_amount ?? 0) > 0).map((line) => line.booking_id as string))];
    const sources = new Map<string, DiscountSource>();
    const from = (client as Partial<SupabaseClient>).from;
    if (!ids.length || typeof from !== 'function') return sources;
    const { data, error } = await (client as SupabaseClient).from('bookings').select('id, promotion_applied').eq('biz_id', bizId).in('id', ids);
    if (error || !Array.isArray(data)) {
        if (error) logError('DiscountSource', 'Failed to read booking benefits', error);
        return sources;
    }
    for (const row of data as { id: string; promotion_applied: unknown }[]) {
        sources.set(row.id, row.promotion_applied ? 'promotion' : 'package');
    }
    return sources;
}

/** Adds `discount_source` to discounted lines whose booking was read; other lines are returned unchanged. */
export function withDiscountSource<T extends LineLike>(lines: T[], sources: Map<string, DiscountSource>): (T & { discount_source?: DiscountSource })[] {
    return lines.map((line) => {
        const source = line.booking_id && Number(line.discount_amount ?? 0) > 0 ? sources.get(line.booking_id) : undefined;
        return source ? { ...line, discount_source: source } : line;
    });
}
