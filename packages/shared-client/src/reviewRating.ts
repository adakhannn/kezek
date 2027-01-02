/**
 * The public rating of masters, branches and salons (docs/RATINGS_V2.md §1): client reviews only.
 * The database keeps `review_count` and `review_avg` (the Bayesian mean of reviews of paid bookings of
 * the last 365 days, NULL while there are fewer than three reviews). Shared by the website and the app,
 * so both show «4.8 ★ · 37 отзывов» or «Новый» by the same rule.
 */

/** Fewer reviews than this show «Новый» instead of a number. */
export const MIN_PUBLIC_REVIEWS = 3;

export type ReviewRatingFields = {
    review_avg?: number | string | null;
    review_count?: number | null;
};

export type PublicReviewRating =
    | { kind: 'new'; count: number }
    | { kind: 'rated'; value: number; count: number; label: string };

function toNumber(value: unknown): number | null {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

/** "4.8": one decimal, clamped to 1–5. */
export function formatReviewAvg(value: number): string {
    return Math.min(5, Math.max(1, value)).toFixed(1);
}

/**
 * What a card shows: a number when there are at least three reviews and the average is known,
 * otherwise «Новый» (also for rows from an older server without the fields).
 */
export function publicReviewRating(fields: ReviewRatingFields | null | undefined): PublicReviewRating {
    const count = Math.max(0, Math.trunc(toNumber(fields?.review_count) ?? 0));
    const avg = toNumber(fields?.review_avg);
    if (count < MIN_PUBLIC_REVIEWS || avg === null) return { kind: 'new', count };
    return { kind: 'rated', value: avg, count, label: formatReviewAvg(avg) };
}

/**
 * Catalog order «по рейтингу»: rated rows by review_avg (then more reviews first), then the rest
 * («Новый») in their current order. Stable.
 */
export function compareByReviewRating(a: ReviewRatingFields, b: ReviewRatingFields): number {
    const ra = publicReviewRating(a);
    const rb = publicReviewRating(b);
    if (ra.kind === 'rated' && rb.kind === 'rated') {
        if (rb.value !== ra.value) return rb.value - ra.value;
        return rb.count - ra.count;
    }
    if (ra.kind === 'rated') return -1;
    if (rb.kind === 'rated') return 1;
    return 0;
}

/** Russian, Kyrgyz and English plural form of a review count: «1 отзыв», «3 отзыва», «5 отзывов». */
export function reviewCountForm(count: number, locale: 'ru' | 'ky' | 'en'): 'one' | 'few' | 'many' {
    const n = Math.abs(Math.trunc(count));
    if (locale === 'ky') return 'one';
    if (locale === 'en') return n === 1 ? 'one' : 'many';
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return 'one';
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'few';
    return 'many';
}

/**
 * Whether the master may show the client the QR for a review: the visit is done, or it has begun (the client is still in the chair).
 * The server asks the same again (private.visit_reviewable).
 */
export function canAskForReview(booking: { status: string | null; start_at: string }, now: number = Date.now()): boolean {
    return booking.status === 'paid' || (booking.status === 'confirmed' && Date.parse(booking.start_at) <= now);
}
