import { serverBillingRu } from '@/app/_components/i18n/dictionaries/serverBilling.ru';
import { reportDatabaseError } from '@/lib/apiErrorHandler';

/**
 * Coded errors of the billing SQL (20261203090000_billing_tariffs.sql): errcode P0001 with a message
 * `CODE[:detail...]`. Each maps to an HTTP status, an error code for clients and a Russian message of
 * serverBilling.ru.ts (withErrorHandler / withRateLimit translate it, FE-10).
 */
export type BillingFailure = {
    ok: false;
    status: 400 | 403 | 404 | 409 | 500;
    error: string;
    message: string;
    details?: Record<string, unknown>;
};

const M = serverBillingRu;

const CODES: Record<string, { status: BillingFailure['status']; error: string; message: string }> = {
    BILLING_NOT_LAUNCHED: { status: 409, error: 'billing_not_launched', message: M['server.billing.notLaunched'] },
    BILLING_SELLER_MISSING: { status: 409, error: 'billing_unavailable', message: M['server.billing.sellerMissing'] },
    BILLING_OFFER_MISSING: { status: 409, error: 'billing_unavailable', message: M['server.billing.offerMissing'] },
    BILLING_OFFER_VERSION_MISMATCH: { status: 409, error: 'offer_outdated', message: M['server.billing.offerOutdated'] },
    BILLING_OFFER_NOT_ACCEPTED: { status: 409, error: 'offer_not_accepted', message: M['server.billing.offerNotAccepted'] },
    BILLING_BUYER_MISSING: { status: 409, error: 'buyer_missing', message: M['server.billing.buyerMissing'] },
    BILLING_PLAN_NOT_FOUND: { status: 400, error: 'validation', message: M['server.billing.planNotFound'] },
    BILLING_FREE_PLAN: { status: 400, error: 'validation', message: M['server.billing.freePlan'] },
    BILLING_DOWNGRADE_NEXT_PERIOD: { status: 409, error: 'downgrade_next_period', message: M['server.billing.downgradeNextPeriod'] },
    BILLING_NOT_A_DOWNGRADE: { status: 400, error: 'validation', message: M['server.billing.notADowngrade'] },
    BILLING_PAYMENT_PENDING: { status: 409, error: 'payment_pending', message: M['server.billing.paymentPending'] },
    BILLING_INVOICE_NOT_FOUND: { status: 404, error: 'not_found', message: M['server.billing.invoiceNotFound'] },
    BILLING_INVOICE_NOT_OPEN: { status: 409, error: 'invoice_not_open', message: M['server.billing.invoiceNotOpen'] },
    BILLING_TOO_MANY_REPORTS: { status: 409, error: 'too_many_reports', message: M['server.billing.tooManyReports'] },
    BILLING_NO_PAID_PERIOD: { status: 409, error: 'no_paid_period', message: M['server.billing.noPaidPeriod'] },
    BILLING_PAYMENT_NOT_FOUND: { status: 404, error: 'not_found', message: M['server.billing.paymentNotFound'] },
    BILLING_PAYMENT_NOT_PENDING: { status: 409, error: 'payment_not_pending', message: M['server.billing.paymentNotPending'] },
    BILLING_PAYMENT_NOT_CONFIRMED: { status: 409, error: 'payment_not_confirmed', message: M['server.billing.paymentNotConfirmed'] },
    BILLING_AMOUNT_MISMATCH: { status: 409, error: 'amount_mismatch', message: M['server.billing.amountMismatch'] },
    BILLING_REASON_REQUIRED: { status: 400, error: 'validation', message: M['server.billing.reasonRequired'] },
    BILLING_REFUND_EXCEEDS: { status: 409, error: 'refund_exceeds', message: M['server.billing.refundExceeds'] },
    BILLING_PROMO_INVALID: { status: 400, error: 'promo_invalid', message: M['server.billing.promoInvalid'] },
    BILLING_PROMO_EXHAUSTED: { status: 409, error: 'promo_exhausted', message: M['server.billing.promoExhausted'] },
    BILLING_PROMO_EXISTS: { status: 409, error: 'conflict', message: M['server.billing.promoExists'] },
    BILLING_OFFER_VERSION_USED: { status: 409, error: 'conflict', message: M['server.billing.offerVersionUsed'] },
    BILLING_BUSINESS_NOT_FOUND: { status: 404, error: 'not_found', message: M['server.billing.businessNotFound'] },
    BILLING_IMMUTABLE: { status: 409, error: 'conflict', message: M['server.billing.immutable'] },
    BILLING_ONLINE_STAFF_OVER_LIMIT: { status: 409, error: 'online_staff_over_limit', message: M['server.billing.onlineStaffOverLimit'] },
};

const CODE_PATTERN = /\b(BILLING_[A-Z_]+)((?::[^\s:]+)*)/;
const STAFF_LIMIT_PATTERN = /STAFF_LIMIT_REACHED:(\d+):(\d+):([a-z_]+)/;

/** The next plan to suggest when a plan's master limit is reached. */
export const NEXT_PLAN: Record<string, string | null> = { start: 'studio', studio: 'salon', salon: 'network', network: null };

function messageOf(error: unknown): string {
    if (typeof error === 'string') return error;
    if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') {
        return (error as { message: string }).message;
    }
    return '';
}

export type StaffLimitFailure = {
    ok: false;
    status: 409;
    error: 'plan_limit';
    message: string;
    details: { code: 'STAFF_LIMIT_REACHED'; active: number; limit: number; plan: string; upgrade_to: string | null };
};

/**
 * The 409 answer for STAFF_LIMIT_REACHED (the staff trigger, every path that activates a master), or
 * null for any other error. details: { code, active, limit, plan, upgrade_to }.
 */
export function staffLimitFailure(error: unknown): StaffLimitFailure | null {
    const match = STAFF_LIMIT_PATTERN.exec(messageOf(error));
    if (!match) return null;
    const [, active, limit, plan] = match;
    const template = plan === 'start' ? M['server.billing.staffLimitStart']
        : plan === 'studio' ? M['server.billing.staffLimitStudio']
            : plan === 'salon' ? M['server.billing.staffLimitSalon']
                : M['server.billing.staffLimitOther'];
    return {
        ok: false,
        status: 409,
        error: 'plan_limit',
        message: template.replace('{limit}', limit),
        details: { code: 'STAFF_LIMIT_REACHED', active: Number(active), limit: Number(limit), plan, upgrade_to: NEXT_PLAN[plan] ?? null },
    };
}

/** A billing command failure: a known code maps to its answer, anything else is a logged 500. */
export function billingFailure(scope: string, error: unknown, fallback: string = M['server.billing.saveFailed']): BillingFailure {
    const staff = staffLimitFailure(error);
    if (staff) return staff;
    const match = CODE_PATTERN.exec(messageOf(error));
    if (match) {
        const code = match[1];
        const detail = match[2] ? match[2].slice(1).split(':') : [];
        if (code === 'BILLING_INVALID_INPUT') {
            const field = detail[0] ?? 'input';
            return { ok: false, status: 400, error: 'validation', message: M['server.billing.invalidField'].replace('{field}', field), details: { code, field } };
        }
        const known = CODES[code];
        if (known) {
            const details: Record<string, unknown> = { code };
            if (code === 'BILLING_OFFER_VERSION_MISMATCH' || code === 'BILLING_OFFER_NOT_ACCEPTED') details.offer_version = detail[0] ?? null;
            if (code === 'BILLING_REFUND_EXCEEDS') details.refundable_tyiyn = Number(detail[0] ?? 0);
            if (code === 'BILLING_AMOUNT_MISMATCH') details.expected_tyiyn = Number(detail[1] ?? 0);
            if (code === 'BILLING_ONLINE_STAFF_OVER_LIMIT') details.limit = Number(detail[0] ?? 0);
            return { ok: false, ...known, details };
        }
    }
    return { ok: false, status: 500, error: 'internal', message: reportDatabaseError(scope, error, fallback) };
}
