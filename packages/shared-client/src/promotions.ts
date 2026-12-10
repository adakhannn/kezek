/**
 * Branch promotions («акции»): the rules the website, the app and the API share (promotions fix pack,
 * R1, R2, R6, R9, 10 Dec 2026). Pure constants, guards and formatters; no runtime dependencies.
 *
 * - Only SUPPORTED_PROMOTION_TYPES may be created, edited, shown to clients or applied. The other enum
 *   values stay in the database for old rows and old builds; the API answers 400 `promotion_type_unavailable`.
 * - `free_after_n_visits` needs an integer `visit_count` 2..1000; `first_visit_discount` an integer
 *   `discount_percent` 1..100. A bad or legacy value means the promotion does not apply (never an error at
 *   settlement); forms and the API reject it.
 * - Client texts never promise: each line carries its condition (`formatPromotionCondition`) and the
 *   booking step adds the note «Скидка учитывается при оплате визита…». The texts live in the dictionaries
 *   of each app (identical on site and app, see the parity test); this module only fills the templates.
 */

export const SUPPORTED_PROMOTION_TYPES = ['free_after_n_visits', 'first_visit_discount'] as const;
export type SupportedPromotionType = (typeof SUPPORTED_PROMOTION_TYPES)[number];

export const PROMOTION_VISIT_COUNT_MIN = 2;
export const PROMOTION_VISIT_COUNT_MAX = 1000;
export const PROMOTION_PERCENT_MIN = 1;
export const PROMOTION_PERCENT_MAX = 100;

export function isSupportedPromotionType(value: unknown): value is SupportedPromotionType {
    return typeof value === 'string' && (SUPPORTED_PROMOTION_TYPES as readonly string[]).includes(value);
}

/** The params key each supported type requires. */
export const PROMOTION_PARAM_KEY: Record<SupportedPromotionType, 'visit_count' | 'discount_percent'> = {
    free_after_n_visits: 'visit_count',
    first_visit_discount: 'discount_percent',
};

function integerInRange(value: unknown, min: number, max: number): number | null {
    // A JSON number only: '5' from a text field must be converted by the form first.
    if (typeof value !== 'number' || !Number.isInteger(value)) return null;
    return value >= min && value <= max ? value : null;
}

/** N of «every N-th visit», or null when missing or invalid (then the promotion does not apply). */
export function promotionVisitCount(params: unknown): number | null {
    if (!params || typeof params !== 'object') return null;
    return integerInRange((params as Record<string, unknown>).visit_count, PROMOTION_VISIT_COUNT_MIN, PROMOTION_VISIT_COUNT_MAX);
}

/** The discount percent, or null when missing or invalid. */
export function promotionDiscountPercent(params: unknown): number | null {
    if (!params || typeof params !== 'object') return null;
    return integerInRange((params as Record<string, unknown>).discount_percent, PROMOTION_PERCENT_MIN, PROMOTION_PERCENT_MAX);
}

export type PromotionValidationCode =
    | 'promotion_type_unavailable'
    | 'visit_count_invalid'
    | 'discount_percent_invalid';

/**
 * Validates a type and the params it would be saved with. null = valid. The same rule as the API and the
 * DB CHECK `branch_promotions_params_by_type_check`.
 */
export function validatePromotionTypeParams(type: unknown, params: unknown): PromotionValidationCode | null {
    if (!isSupportedPromotionType(type)) return 'promotion_type_unavailable';
    if (type === 'free_after_n_visits') return promotionVisitCount(params) === null ? 'visit_count_invalid' : null;
    return promotionDiscountPercent(params) === null ? 'discount_percent_invalid' : null;
}

/** Dictionary templates for the condition line; `{n}` and `{percent}` are replaced. */
export type PromotionConditionTemplates = {
    /** ru «Каждый {n}-й визит в этом филиале — бесплатно» */
    freeAfterN: string;
    /** ru «Скидка {percent}% на первый визит в салон» */
    firstVisit: string;
};

export type PromotionLike = {
    promotion_type?: string | null;
    params?: unknown;
};

/**
 * The client-facing condition of a promotion («Каждый 5-й визит в этом филиале — бесплатно»), or null when
 * the type is not supported or its params are invalid — such a promotion must not be shown to clients.
 */
export function formatPromotionCondition(promo: PromotionLike, templates: PromotionConditionTemplates): string | null {
    if (promo.promotion_type === 'free_after_n_visits') {
        const n = promotionVisitCount(promo.params);
        return n === null ? null : templates.freeAfterN.replace(/\{n\}/g, String(n));
    }
    if (promo.promotion_type === 'first_visit_discount') {
        const percent = promotionDiscountPercent(promo.params);
        return percent === null ? null : templates.firstVisit.replace(/\{percent\}/g, String(percent));
    }
    return null;
}

/** A promotion clients may see: a supported type with valid params. */
export function isClientVisiblePromotion(promo: PromotionLike): boolean {
    return validatePromotionTypeParams(promo.promotion_type, promo.params) === null;
}

/**
 * Whether a promotion is in its validity window on a business-local day `YYYY-MM-DD` (inclusive dates,
 * as the database compares them). Use `businessLocalDate` for "today".
 */
export function isPromotionValidOnDay(
    promo: { valid_from?: string | null; valid_to?: string | null },
    day: string,
): boolean {
    if (promo.valid_from && promo.valid_from.slice(0, 10) > day) return false;
    if (promo.valid_to && promo.valid_to.slice(0, 10) < day) return false;
    return true;
}

/** The calendar day `YYYY-MM-DD` in the business time zone (default Asia/Bishkek). */
export function businessLocalDate(timeZone: string | null | undefined, at: Date = new Date()): string {
    const tz = timeZone && timeZone.trim() ? timeZone.trim() : 'Asia/Bishkek';
    try {
        // en-CA formats as YYYY-MM-DD.
        return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
    } catch {
        return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bishkek', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
    }
}

/** Machine code of the revert command's errors (POST …/bookings/[id]/promotion/revert). */
export const PROMOTION_REVERT_ERROR_CODES = [
    'promotion_not_applied', 'promotion_revert_shift_closed', 'promotion_revert_reason_required', 'promotion_revert_retry',
] as const;
export type PromotionRevertErrorCode = (typeof PROMOTION_REVERT_ERROR_CODES)[number];
