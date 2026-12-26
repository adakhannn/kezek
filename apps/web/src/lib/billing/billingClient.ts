/**
 * Browser side of the tariff API (client-safe): one fetch helper for the dashboard and super admin
 * pages and the mapping of every error code of the contracts (docs/api/BUSINESS_WORKFLOWS.md
 * «Тариф и оплата», docs/api/ADMIN_API.md, lib/billing/billingErrors.ts) to a localized message.
 */

import { bizHeaders } from '@/lib/requestedBusinessHeader';

export type Translate = (key: string, fallback?: string) => string;

export type BillingApiFailure = {
    ok: false;
    status: number;
    /** `error` of the answer: billing_not_launched, validation, plan_limit, network, ... */
    error: string;
    /** `details.code` of the answer (BILLING_SELLER_MISSING, STAFF_LIMIT_REACHED, ...) when present. */
    code: string | null;
    /** The server's own message (already in the request language), used only as a last resort. */
    message: string | null;
    details: Record<string, unknown> | null;
};

export type BillingApiResult<T> = { ok: true; data: T } | BillingApiFailure;

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** The failure of an answer body (or of no body) with its HTTP status. */
export function readBillingFailure(status: number, payload: unknown): BillingApiFailure {
    const body = asRecord(payload);
    const details = asRecord(body?.details);
    const rawError = body?.error;
    const error = typeof rawError === 'string' ? rawError
        : typeof asRecord(rawError)?.code === 'string' ? String(asRecord(rawError)?.code)
            : status === 429 ? 'rate_limited' : status === 401 ? 'auth' : status === 403 ? 'forbidden' : 'internal';
    const message = typeof body?.message === 'string' ? body.message
        : typeof asRecord(rawError)?.message === 'string' ? String(asRecord(rawError)?.message) : null;
    return { ok: false, status, error, code: typeof details?.code === 'string' ? details.code : null, message, details };
}

/** fetch + the `{ ok, data }` envelope; a network failure is `error: 'network'`. */
export async function billingRequest<T>(url: string, init?: RequestInit): Promise<BillingApiResult<T>> {
    let response: Response;
    try {
        response = await fetch(url, { cache: 'no-store', ...init });
    } catch {
        return { ok: false, status: 0, error: 'network', code: null, message: null, details: null };
    }
    const payload: unknown = await response.json().catch(() => null);
    const body = asRecord(payload);
    if (!response.ok || !body || body.ok === false) return readBillingFailure(response.status, payload);
    return { ok: true, data: (body.data ?? body) as T };
}

/** A JSON POST/PUT through billingRequest. `bizId`: the business on screen; the server refuses (409) when another one is current. */
export function billingSend<T>(url: string, body: unknown, method: 'POST' | 'PUT' = 'POST', bizId?: string): Promise<BillingApiResult<T>> {
    return billingRequest<T>(url, {
        method,
        headers: { 'content-type': 'application/json', ...bizHeaders(bizId) },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
}

const FIELD_KEYS: Record<string, string> = {
    legal_name: 'billing.field.legalName',
    inn: 'billing.field.inn',
    address: 'billing.field.address',
    method: 'billing.field.method',
    paid_on: 'billing.field.paidOn',
    bank_reference: 'billing.field.bankReference',
    payer_name: 'billing.field.payerName',
    payer_inn: 'billing.field.payerInn',
    receipt: 'billing.field.receipt',
    plan_code: 'billing.field.plan',
    billing_cycle: 'billing.field.cycle',
    offer_version: 'billing.field.offerVersion',
    reason: 'billing.field.reason',
    amount_tyiyn: 'billing.field.amount',
    period_end: 'billing.field.periodEnd',
    code: 'billing.field.promoCode',
    esf_number: 'billing.field.esf',
    kkm_receipt_no: 'billing.field.kkm',
};

/** The localized name of a field of a 400 validation answer, or the raw field name. */
export function billingFieldLabel(field: string, t: Translate): string {
    const base = field.split('.')[0];
    const known = FIELD_KEYS[field] ?? FIELD_KEYS[base];
    return known ? t(known) : field;
}

/**
 * The message a person sees for a failed tariff request. Every code of the contracts has its own
 * dictionary text; an unknown code falls back to the server's localized message, then a generic one.
 */
export function billingErrorMessage(failure: Pick<BillingApiFailure, 'error' | 'code' | 'message' | 'details' | 'status'> | null | undefined, t: Translate): string {
    if (!failure) return t('billing.error.generic', 'Не удалось выполнить действие. Попробуйте ещё раз.');
    const { error, code, details } = failure;
    switch (code) {
        case 'BILLING_SELLER_MISSING': return t('billing.error.sellerMissing', 'Счета пока не выставляются: реквизиты Kelchi не заполнены. Попробуйте позже.');
        case 'BILLING_OFFER_MISSING': return t('billing.error.offerMissing', 'Оферта для бизнесов ещё не опубликована. Попробуйте позже.');
        case 'BILLING_PLAN_NOT_FOUND': return t('billing.error.planNotFound', 'Тариф не найден. Обновите страницу.');
        case 'BILLING_FREE_PLAN': return t('billing.error.freePlan', 'Тариф «Старт» бесплатный: счёт не нужен.');
        case 'BILLING_NOT_A_DOWNGRADE': return t('billing.error.notADowngrade', 'Выберите тариф дешевле текущего.');
        case 'BILLING_REASON_REQUIRED': return t('billing.error.reasonRequired', 'Укажите причину.');
        case 'BILLING_PROMO_EXISTS': return t('billing.error.promoExists', 'Такой промокод уже есть.');
        case 'BILLING_OFFER_VERSION_USED': return t('billing.error.offerVersionUsed', 'Эта версия оферты уже использовалась. Укажите новый номер версии.');
        case 'BILLING_IMMUTABLE': return t('billing.error.immutable', 'Документ нельзя изменить.');
        case 'BILLING_PAYMENT_NOT_FOUND': return t('billing.error.paymentNotFound', 'Оплата не найдена.');
        case 'BILLING_BUSINESS_NOT_FOUND': return t('billing.error.businessNotFound', 'Бизнес не найден.');
        default: break;
    }
    switch (error) {
        // The server's text names the reason and what to do (the same on every cabinet form).
        case 'business_mismatch': return failure.message ?? t('billing.error.generic', 'Не удалось выполнить действие. Попробуйте ещё раз.');
        case 'network': return t('billing.error.network', 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.');
        case 'auth': return t('billing.error.auth', 'Сессия истекла. Войдите снова.');
        case 'forbidden': return t('billing.error.forbidden', 'Тарифом и оплатой управляет только владелец бизнеса.');
        case 'rate_limited':
        case 'rate_limit_exceeded': return t('billing.error.rateLimited', 'Слишком много действий подряд. Подождите несколько минут.');
        case 'service_unavailable': return t('billing.error.serviceUnavailable', 'Сервис временно недоступен. Повторите позже.');
        case 'billing_not_launched': return t('billing.error.notLaunched', 'Тарифы ещё не запущены: сейчас всё бесплатно.');
        case 'billing_unavailable': return t('billing.error.unavailable', 'Счета временно не выставляются. Попробуйте позже.');
        case 'offer_outdated': return t('billing.error.offerOutdated', 'Оферта обновилась. Ознакомьтесь с новой версией и примите её.');
        case 'offer_not_accepted': return t('billing.error.offerNotAccepted', 'Примите оферту и правила тарифов, чтобы получить счёт.');
        case 'buyer_missing': return t('billing.error.buyerMissing', 'Укажите наименование, ИНН и адрес покупателя, чтобы получить счёт.');
        case 'downgrade_next_period': return t('billing.error.downgradeNextPeriod', 'Переход на более дешёвый тариф действует со следующего периода.');
        case 'payment_pending': return t('billing.error.paymentPending', 'Оплата по открытому счёту ещё проверяется. Дождитесь решения.');
        case 'invoice_not_open': return t('billing.error.invoiceNotOpen', 'Счёт уже оплачен или отменён.');
        case 'too_many_reports': return t('billing.error.tooManyReports', 'По этому счёту уже есть сообщения об оплате на проверке.');
        case 'no_paid_period': return t('billing.error.noPaidPeriod', 'Нет оплаченного периода.');
        case 'payment_not_pending': return t('billing.error.paymentNotPending', 'Оплата уже рассмотрена.');
        case 'payment_not_confirmed': return t('billing.error.paymentNotConfirmed', 'Возврат возможен только по подтверждённой оплате.');
        case 'amount_mismatch': return t('billing.error.amountMismatch', 'Сумма оплаты не совпадает с суммой счёта.');
        case 'refund_exceeds': {
            const refundable = Number(details?.refundable_tyiyn ?? NaN);
            const base = t('billing.error.refundExceeds', 'Сумма возврата больше остатка оплаты.');
            if (!Number.isFinite(refundable)) return base;
            const rest = t('billing.error.refundable', 'Можно вернуть: {amount} сом.').replace('{amount}', (refundable / 100).toFixed(2).replace(/\.00$/, ''));
            return `${base} ${rest}`;
        }
        case 'promo_invalid': return t('billing.error.promoInvalid', 'Промокод недействителен.');
        case 'promo_exhausted': return t('billing.error.promoExhausted', 'Промокод больше нельзя использовать.');
        case 'not_found': return t('billing.error.notFound', 'Не найдено. Обновите страницу.');
        case 'conflict': return t('billing.error.conflict', 'Действие не выполнено: данные уже изменились. Обновите страницу.');
        case 'plan_limit': return t('billing.error.planLimit', 'Достигнут лимит тарифа. Смените тариф в разделе «Тариф и оплата».');
        case 'plan_feature_required': return t('billing.error.featureRequired', 'Этот раздел доступен на более высоком тарифе.');
        case 'validation': {
            const field = typeof details?.field === 'string' ? details.field : null;
            if (field === 'receipt' || failure.message?.includes('JPEG')) {
                return t('billing.error.receiptInvalid', 'Приложите чек в формате JPEG, PNG, WebP или PDF до 5 МБ.');
            }
            if (field && field !== 'body') return t('billing.error.field', 'Проверьте поле: {field}').replace('{field}', billingFieldLabel(field, t));
            return t('billing.error.validation', 'Проверьте заполненные поля.');
        }
        default:
            return t('billing.error.generic', 'Не удалось выполнить действие. Попробуйте ещё раз.');
    }
}
