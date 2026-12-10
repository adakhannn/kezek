/**
 * One validation for POST and PATCH of branch promotions (promotions fix pack R1, R2, R10; DB CHECK
 * branch_promotions_params_by_type_check). PATCH merges the body with the current row and validates the
 * result, so a type change without the new type's params, or dates that cross, are a 400 — never a 500 or a
 * silently dead promotion.
 */
import {
    PROMOTION_PARAM_KEY,
    isPromotionValidOnDay,
    isSupportedPromotionType,
    validatePromotionTypeParams,
    type SupportedPromotionType,
} from '@shared-client/promotions';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';

export const PROMOTION_TITLE_MAX = 200;
export const PROMOTION_DESCRIPTION_MAX = 2000;

export type PromotionValidationFailure = {
    ok: false;
    status: 400;
    error: 'validation';
    message: string;
    details: { field: string; code: string };
};

export type PromotionRowLike = {
    promotion_type: string;
    params: unknown;
    is_active: boolean;
    valid_from: string | null;
    valid_to: string | null;
};

/** The columns a create or update writes, already normalized. */
export type PromotionWrite = Partial<{
    promotion_type: SupportedPromotionType;
    params: Record<string, number>;
    title_ru: string;
    title_ky: string | null;
    title_en: string | null;
    description_ru: string | null;
    description_ky: string | null;
    description_en: string | null;
    is_active: boolean;
    valid_from: string | null;
    valid_to: string | null;
}>;

const fail = (message: string, field: string, code: string): PromotionValidationFailure => ({
    ok: false, status: 400, error: 'validation', message, details: { field, code },
});

const M = {
    type: serverBookingRu['server.booking.promotionTypeUnavailable'],
    visitCount: serverBookingRu['server.booking.promotionVisitCountInvalid'],
    discount: serverBookingRu['server.booking.promotionDiscountInvalid'],
    required: serverBookingRu['server.booking.promotionTypeAndTitleRequired'],
    dates: serverBookingRu['server.booking.promotionDatesInvalid'],
    tooLong: serverBookingRu['server.booking.promotionTextTooLong'],
    body: serverBookingRu['server.booking.promotionBodyInvalid'],
};

/** A real calendar day YYYY-MM-DD, null for empty, undefined for anything else (invalid). */
function parseDay(value: unknown): string | null | undefined {
    if (value === null || value === '') return null;
    if (typeof value !== 'string') return undefined;
    const day = value.trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
    const date = new Date(`${day}T00:00:00Z`);
    return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day ? undefined : day;
}

function text(value: unknown, max: number): string | null | undefined {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    if (trimmed.length > max) return undefined;
    return trimmed || null;
}

/**
 * Validates a create (current = null) or an update (current = the row) and returns the columns to write.
 * Only the params key of the resulting type is kept (`{ visit_count }` or `{ discount_percent }`).
 */
export function validatePromotionWrite(
    body: unknown,
    current: PromotionRowLike | null,
): { ok: true; write: PromotionWrite } | PromotionValidationFailure {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(M.body, 'body', 'invalid');
    const input = body as Record<string, unknown>;
    const write: PromotionWrite = {};

    const typeGiven = input.promotion_type !== undefined;
    const type = typeGiven ? input.promotion_type : current?.promotion_type;
    // Hidden types (R1): not offered, not created, not edited. Switching one off or deleting it stays possible.
    const onlyDeactivates = current !== null && Object.keys(input).every((key) => key === 'is_active') && input.is_active === false;
    if (!onlyDeactivates && !isSupportedPromotionType(type)) {
        return fail(M.type, 'promotion_type', 'promotion_type_unavailable');
    }
    if (onlyDeactivates) return { ok: true, write: { is_active: false } };
    const supportedType = type as SupportedPromotionType;
    if (typeGiven) write.promotion_type = supportedType;

    // Params: the body's when given, else the current row's; a type change needs the new type's params.
    if (input.params !== undefined && (input.params === null || typeof input.params !== 'object' || Array.isArray(input.params))) {
        return fail(M.body, 'params', 'invalid');
    }
    const params = input.params !== undefined ? input.params : current?.params;
    const invalid = validatePromotionTypeParams(supportedType, params);
    if (invalid === 'visit_count_invalid') return fail(M.visitCount, 'params.visit_count', invalid);
    if (invalid === 'discount_percent_invalid') return fail(M.discount, 'params.discount_percent', invalid);
    if (input.params !== undefined || typeGiven) {
        const key = PROMOTION_PARAM_KEY[supportedType];
        write.params = { [key]: (params as Record<string, number>)[key] };
    }

    if (current === null || input.title_ru !== undefined) {
        const title = text(input.title_ru, PROMOTION_TITLE_MAX);
        if (title === undefined) return fail(M.tooLong, 'title_ru', 'too_long');
        if (!title) return fail(M.required, 'title_ru', 'required');
        write.title_ru = title;
    }
    for (const key of ['title_ky', 'title_en'] as const) {
        if (input[key] === undefined) continue;
        const value = text(input[key], PROMOTION_TITLE_MAX);
        if (value === undefined) return fail(M.tooLong, key, 'too_long');
        write[key] = value;
    }
    for (const key of ['description_ru', 'description_ky', 'description_en'] as const) {
        if (input[key] === undefined) continue;
        const value = text(input[key], PROMOTION_DESCRIPTION_MAX);
        if (value === undefined) return fail(M.tooLong, key, 'too_long');
        write[key] = value;
    }

    if (input.is_active !== undefined) {
        if (typeof input.is_active !== 'boolean') return fail(M.body, 'is_active', 'invalid');
        write.is_active = input.is_active;
    } else if (current === null) {
        write.is_active = true;
    }

    for (const key of ['valid_from', 'valid_to'] as const) {
        if (input[key] === undefined) continue;
        const day = parseDay(input[key]);
        if (day === undefined) return fail(M.dates, key, 'invalid_date');
        write[key] = day;
    }
    const from = write.valid_from !== undefined ? write.valid_from : current?.valid_from ?? null;
    const to = write.valid_to !== undefined ? write.valid_to : current?.valid_to ?? null;
    if (from && to && from > to) return fail(M.dates, 'valid_to', 'dates_order');

    return { ok: true, write };
}

/**
 * R8: an update needs the plan feature when it switches the promotion on or changes its type or params, or
 * (N10, `today` = the business-local day) gives an active promotion dates that bring it back into its window:
 * an ended or not yet started promotion becoming live again. Switching off, deleting, editing texts and other
 * date edits never do. The database trigger enforce_plan_feature_promotions applies the same rule to direct
 * client writes (20261226090500).
 */
export function promotionUpdateNeedsPlan(write: PromotionWrite, current: PromotionRowLike, today: string | null = null): boolean {
    if (write.is_active === true && !current.is_active) return true;
    if (write.promotion_type !== undefined && write.promotion_type !== current.promotion_type) return true;
    if (write.params !== undefined && JSON.stringify(write.params) !== JSON.stringify(normalizedParams(current))) return true;
    if (today && current.is_active && write.is_active !== false && (write.valid_from !== undefined || write.valid_to !== undefined)) {
        const next = {
            valid_from: write.valid_from !== undefined ? write.valid_from : current.valid_from,
            valid_to: write.valid_to !== undefined ? write.valid_to : current.valid_to,
        };
        if (!isPromotionValidOnDay(current, today) && isPromotionValidOnDay(next, today)) return true;
    }
    return false;
}

function normalizedParams(current: PromotionRowLike): Record<string, unknown> {
    if (!isSupportedPromotionType(current.promotion_type)) return {};
    const key = PROMOTION_PARAM_KEY[current.promotion_type];
    const params = (current.params ?? {}) as Record<string, unknown>;
    return { [key]: params[key] };
}
