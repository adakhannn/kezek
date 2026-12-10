import { createTranslate, type MobileI18nKey, type Translate } from '../../../i18n';
import { getApiErrorStatus } from '../../../lib/errors';
import {
    DISCOUNT_MAX,
    DISCOUNT_MIN,
    isSupportedPromotionType,
    promotionCondition,
    VISIT_COUNT_MAX,
    VISIT_COUNT_MIN,
} from '../../../lib/promotions';
import type { Promotion, PromotionType } from './catalogApi';
import { apiErrorBody, catalogErrorText } from './catalogErrors';

/**
 * The types an owner may choose (fix pack R1): birthday and referral promotions are hidden until they
 * really exist. Old rows of those types still list, switch off and delete.
 */
export const PROMOTION_TYPES: { value: PromotionType; label: MobileI18nKey; description: MobileI18nKey }[] = [
    { value: 'free_after_n_visits', label: 'catalog.branches.promotions.type.freeAfterNVisits', description: 'catalog.branches.promotions.type.freeAfterNVisitsDesc' },
    { value: 'first_visit_discount', label: 'catalog.branches.promotions.type.firstVisitDiscount', description: 'catalog.branches.promotions.type.firstVisitDiscountDesc' },
];

const LEGACY_TYPE_LABELS: Partial<Record<PromotionType, MobileI18nKey>> = {
    referral_free: 'catalog.branches.promotions.type.referralFree',
    referral_discount_50: 'catalog.branches.promotions.type.referralDiscount50',
    birthday_discount: 'catalog.branches.promotions.type.birthdayDiscount',
};

export function promotionTypeLabel(type: PromotionType): MobileI18nKey | null {
    return PROMOTION_TYPES.find((item) => item.value === type)?.label ?? LEGACY_TYPE_LABELS[type] ?? null;
}

export function hasDiscount(type: PromotionType): boolean {
    return type === 'first_visit_discount';
}

export type PromotionFormState = {
    /** null: an old promotion of a hidden type; the owner has to choose a supported one to save. */
    promotion_type: PromotionType | null;
    /** As typed; '' is "not set". */
    visit_count: string;
    discount_percent: string;
    /** Other params of an existing promotion, kept as they are. */
    extraParams: Record<string, unknown>;
    title_ru: string;
    title_ky: string;
    title_en: string;
    description_ru: string;
    description_ky: string;
    description_en: string;
    is_active: boolean;
    valid_from: string;
    valid_to: string;
};

export function newPromotionForm(): PromotionFormState {
    return {
        promotion_type: 'free_after_n_visits',
        visit_count: '',
        discount_percent: '',
        extraParams: {},
        title_ru: '',
        title_ky: '',
        title_en: '',
        description_ru: '',
        description_ky: '',
        description_en: '',
        is_active: true,
        valid_from: '',
        valid_to: '',
    };
}

function numberText(value: unknown): string {
    return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}

type PromotionLocale = 'ru' | 'ky' | 'en';
const TRANSLATE = { ru: createTranslate('ru'), ky: createTranslate('ky'), en: createTranslate('en') };

/** The condition text a title is filled with when the owner leaves it empty (P11), per language. */
function autoTitle(promotion: { promotion_type: string; params?: Record<string, unknown> | null }, locale: PromotionLocale): string {
    return promotionCondition(promotion, TRANSLATE[locale]) ?? '';
}

export function promotionFormFrom(promotion: Promotion): PromotionFormState {
    const { visit_count, discount_percent, ...extraParams } = promotion.params ?? {};
    // A title the app filled with the condition is shown empty, so a new N or percent renames it too.
    const title = (locale: PromotionLocale, value: string | null | undefined) => {
        const text = value ?? '';
        return text && text === autoTitle(promotion, locale) ? '' : text;
    };
    return {
        promotion_type: isSupportedPromotionType(promotion.promotion_type) ? promotion.promotion_type : null,
        visit_count: numberText(visit_count),
        discount_percent: numberText(discount_percent),
        extraParams,
        title_ru: title('ru', promotion.title_ru),
        title_ky: title('ky', promotion.title_ky),
        title_en: title('en', promotion.title_en),
        description_ru: promotion.description_ru ?? '',
        description_ky: promotion.description_ky ?? '',
        description_en: promotion.description_en ?? '',
        is_active: promotion.is_active,
        valid_from: promotion.valid_from ?? '',
        valid_to: promotion.valid_to ?? '',
    };
}

/** Switching the type clears its parameters: the owner types them, nothing is filled silently (R2, R10). */
export function changePromotionType(form: PromotionFormState, type: PromotionType): PromotionFormState {
    return {
        ...form,
        promotion_type: type,
        visit_count: '',
        discount_percent: '',
        extraParams: {},
    };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** '' or a real calendar date as YYYY-MM-DD. */
export function isOptionalDate(value: string): boolean {
    if (value === '') return true;
    if (!DATE.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** A whole number typed by the owner, or null for anything else ('', '7.5', '1e3'). */
function wholeNumber(value: string): number | null {
    const text = value.trim();
    return /^\d+$/.test(text) ? Number(text) : null;
}

export type PromotionFormErrors = Partial<Record<'promotion_type' | 'visit_count' | 'discount_percent' | 'valid_from' | 'valid_to', MobileI18nKey>>;

/** The form's inline errors before anything is sent (R2, R10): empty means the form can be saved. */
export function validatePromotionForm(form: PromotionFormState): PromotionFormErrors {
    const errors: PromotionFormErrors = {};
    if (!form.promotion_type || !isSupportedPromotionType(form.promotion_type)) {
        errors.promotion_type = 'promotion.typeUnavailable';
        return errors;
    }
    if (form.promotion_type === 'free_after_n_visits') {
        const n = wholeNumber(form.visit_count);
        if (n === null || n < VISIT_COUNT_MIN || n > VISIT_COUNT_MAX) errors.visit_count = 'catalog.branches.promotions.validation.visitCount';
    }
    if (hasDiscount(form.promotion_type)) {
        const percent = wholeNumber(form.discount_percent);
        if (percent === null || percent < DISCOUNT_MIN || percent > DISCOUNT_MAX) errors.discount_percent = 'catalog.branches.promotions.validation.discount';
    }
    if (!isOptionalDate(form.valid_from.trim())) errors.valid_from = 'catalog.app.dateInvalid';
    if (!isOptionalDate(form.valid_to.trim())) errors.valid_to = 'catalog.app.dateInvalid';
    if (!errors.valid_from && !errors.valid_to && form.valid_from.trim() && form.valid_to.trim() && form.valid_from.trim() > form.valid_to.trim()) {
        errors.valid_to = 'catalog.branches.promotions.validation.period';
    }
    return errors;
}

/**
 * The body of POST /promotions or PATCH /promotions/[id] for a form that passed validatePromotionForm.
 * An empty title is stored as the condition in each language (P11: never the owner's UI language in
 * title_ru); empty ky/en texts are sent as null so clients fall back to Russian.
 */
export function buildPromotionPayload(form: PromotionFormState) {
    const type = form.promotion_type ?? 'free_after_n_visits';
    const params: Record<string, unknown> = { ...form.extraParams };
    if (type === 'free_after_n_visits') params.visit_count = wholeNumber(form.visit_count);
    if (hasDiscount(type)) params.discount_percent = wholeNumber(form.discount_percent);
    const shape = { promotion_type: type, params };
    const text = (value: string) => value.trim() || null;
    return {
        promotion_type: type,
        params,
        title_ru: form.title_ru.trim() || autoTitle(shape, 'ru'),
        title_ky: form.title_ky.trim() || (form.title_ru.trim() ? null : autoTitle(shape, 'ky') || null),
        title_en: form.title_en.trim() || (form.title_ru.trim() ? null : autoTitle(shape, 'en') || null),
        description_ru: text(form.description_ru),
        description_ky: text(form.description_ky),
        description_en: text(form.description_en),
        is_active: form.is_active,
        valid_from: form.valid_from.trim() || null,
        valid_to: form.valid_to.trim() || null,
    };
}

/** Whether the form differs from what it opened with (the discard question on back and «Отмена»). */
export function isPromotionFormDirty(initial: PromotionFormState, form: PromotionFormState): boolean {
    return JSON.stringify(initial) !== JSON.stringify(form);
}

/** The website's promotionSaveErrorMessage: API machine codes become localized texts. */
export function promotionSaveErrorKey(error: unknown): MobileI18nKey {
    const body = apiErrorBody(error);
    if (body?.error === 'validation' || body?.error === 'promotion_type_unavailable') {
        const field = body.details && typeof body.details === 'object' ? (body.details as { field?: unknown }).field : undefined;
        if (field === 'promotion_type' || body.error === 'promotion_type_unavailable') return 'promotion.typeUnavailable';
        if (field === 'params.visit_count') return 'catalog.branches.promotions.validation.visitCount';
        if (field === 'params.discount_percent') return 'catalog.branches.promotions.validation.discount';
        if (field === 'valid_to' || field === 'valid_from') return 'catalog.branches.promotions.validation.period';
        return 'catalog.branches.promotions.validation.general';
    }
    return 'catalog.branches.promotions.error.save';
}

/**
 * The toast of a failed switch or delete (R10): validation codes become our texts, a refused request
 * shows the server's localized message, anything else the app's general error; never a raw code.
 */
export function promotionActionErrorText(error: unknown, fallback: string, t: Translate): string {
    const body = apiErrorBody(error);
    if (body?.error === 'validation' || body?.error === 'promotion_type_unavailable') return t(promotionSaveErrorKey(error));
    const message = typeof body?.message === 'string' ? body.message.trim() : '';
    const status = getApiErrorStatus(error);
    // A bare machine code ("internal", "not_found") is not a message for people.
    if (status !== undefined && status < 500 && /^[a-z0-9_]+$/.test(message)) return fallback;
    return catalogErrorText(error, fallback, t);
}

/** The parameter line of a promotion card: its condition, or «недоступен» for a hidden type. */
export function promotionParamsText(promotion: Promotion, t: Translate): string | null {
    if (!isSupportedPromotionType(promotion.promotion_type)) return t('promotion.typeUnavailable');
    return promotionCondition(promotion, t);
}
