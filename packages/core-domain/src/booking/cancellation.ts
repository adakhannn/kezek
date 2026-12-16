/**
 * Why a business cancelled a client's booking (docs/BOOKING_CANCELLATION.md). The client sees the reason, so the list
 * avoids a person's health on purpose: an ill master is «Мастер не сможет принять». The same codes and length are
 * checked by private.booking_reason_setting (20261231160000).
 */
export const CANCEL_REASON_CODES = ['master_unavailable', 'client_asked', 'business_closed', 'mistake', 'other'] as const;
export type CancelReasonCode = (typeof CANCEL_REASON_CODES)[number];

/** Length of the typed reason, which only «Другое» takes. */
export const CANCEL_REASON_TEXT_MIN = 5;
export const CANCEL_REASON_TEXT_MAX = 200;

/** The body of the cancel commands; an app of before the change sends none. */
export type CancelReason = { reason_code: CancelReasonCode; reason_text?: string };

export function isCancelReasonCode(value: unknown): value is CancelReasonCode {
    return typeof value === 'string' && (CANCEL_REASON_CODES as readonly string[]).includes(value);
}

/** The typed reason as it is stored: one line, no outer spaces. */
export function normalizeCancelReasonText(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}

/** The reason the form holds, or null while it cannot be sent (nothing picked, or «Другое» without a text). */
export function buildCancelReason(code: CancelReasonCode | null, text = ''): CancelReason | null {
    if (!code) return null;
    if (code !== 'other') return { reason_code: code };
    const value = normalizeCancelReasonText(text);
    return value.length >= CANCEL_REASON_TEXT_MIN && value.length <= CANCEL_REASON_TEXT_MAX ? { reason_code: code, reason_text: value } : null;
}

/** Who cancelled, as a client may know it: never the person's name or role in the salon. */
export type CancelledBy = 'client' | 'business' | 'system';

export function cancelledBy(actorRole: unknown): CancelledBy {
    return actorRole === 'client' ? 'client' : actorRole === 'system' || !actorRole ? 'system' : 'business';
}
