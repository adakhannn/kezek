import { bookingAttemptOf } from '@shared-client/bookingAttempt';

import type { ApiErrorResponse } from './apiErrorHandler';
import { acknowledgeBookingRequest, getBookingRequestHeaders } from './bookingRequestClient';
import { FUNNEL_SESSION_HEADER } from './funnelEvents';
import { LOCALE_HEADER } from './localeHeader';

export type QuickBookGuestClientInput = {
    biz_id: string;
    branch_id: string;
    service_id?: string;
    services?: { service_id: string; duration_min: number; order_index?: number }[];
    staff_id: string;
    /** «Любой мастер», as in QuickHoldClientInput. */
    any_staff?: boolean;
    start_at: string;
    client_name: string;
    client_phone: string;
    client_email?: string | null;
    /** What the guest asks for with this visit. */
    client_note?: string;
};

type QuickBookGuestSuccessPayload = {
    booking_id?: string;
    confirmed?: boolean;
};

type QuickBookGuestResponseBody =
    | ({
          ok: true;
          booking_id?: string;
          data?: QuickBookGuestSuccessPayload;
      } & Record<string, unknown>)
    | ApiErrorResponse;

export class QuickBookGuestClientError extends Error {
    status: number;
    details?: unknown;
    /** The API error code (e.g. guest_phone_business_limit). */
    code?: string;

    constructor(message: string, options?: { status?: number; details?: unknown; code?: string }) {
        super(message);
        this.name = 'QuickBookGuestClientError';
        this.status = options?.status ?? 500;
        this.details = options?.details;
        this.code = options?.code;
    }
}

function extractBookingId(body: QuickBookGuestResponseBody): string | null {
    if (!body || typeof body !== 'object' || !('ok' in body) || body.ok !== true) {
        return null;
    }

    if ('booking_id' in body && typeof body.booking_id === 'string') {
        return body.booking_id;
    }

    if (
        body.data &&
        typeof body.data === 'object' &&
        'booking_id' in body.data &&
        typeof body.data.booking_id === 'string'
    ) {
        return body.data.booking_id;
    }

    return null;
}

export async function createGuestBookingRequest(
    input: QuickBookGuestClientInput,
    deps: {
        fetchImpl?: typeof fetch;
        requestHeaders?: (input: object, guest: boolean) => Promise<Record<string, string>>;
        acknowledgeRequest?: typeof acknowledgeBookingRequest;
        /** The Turnstile widget token (security package 2); sent only when the form has one. */
        captchaToken?: string | null;
        /** The website's anonymous funnel session: the server records booking_success under it. */
        funnelSessionId?: string | null;
        /** The page language: messages about the booking follow it. A header, so it never changes the request identity. */
        locale?: string;
    } = {},
): Promise<{ bookingId: string }> {
    const fetchImpl = deps.fetchImpl ?? fetch;
    const attempt = bookingAttemptOf(input);
    const requestHeaders = await (deps.requestHeaders ?? getBookingRequestHeaders)(attempt, true);
    const response = await fetchImpl('/api/quick-book-guest', {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            ...requestHeaders,
            ...(deps.captchaToken ? { 'X-Turnstile-Token': deps.captchaToken } : {}),
            ...(deps.locale ? { [LOCALE_HEADER]: deps.locale } : {}),
            ...(deps.funnelSessionId ? { [FUNNEL_SESSION_HEADER]: deps.funnelSessionId } : {}),
        },
        body: JSON.stringify(input),
    });

    const body = (await response.json().catch(() => ({}))) as QuickBookGuestResponseBody;
    const bookingId = extractBookingId(body);

    if (!response.ok || !body || typeof body !== 'object' || !('ok' in body) || body.ok !== true) {
        const message =
            body && typeof body === 'object' && 'message' in body && typeof body.message === 'string'
                ? body.message
                : body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
                  ? body.error
                  : 'Failed to create guest booking';

        throw new QuickBookGuestClientError(message, {
            status: response.status,
            details:
                body && typeof body === 'object' && 'details' in body ? body.details : undefined,
            code: body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : undefined,
        });
    }

    const confirmed = body.data?.confirmed ?? body.confirmed;
    if (!bookingId || confirmed !== true) {
        throw new QuickBookGuestClientError('Booking confirmation is unavailable; retry the same request', {
            status: response.status,
            details: body,
        });
    }

    // A storage cleanup failure keeps a replayable receipt, never a false error.
    try { await (deps.acknowledgeRequest ?? acknowledgeBookingRequest)(attempt, true, requestHeaders); } catch { /* Keep the receipt identity. */ }
    return { bookingId };
}
