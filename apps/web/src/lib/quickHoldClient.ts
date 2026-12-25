import { bookingAttemptOf } from '@shared-client/bookingAttempt';

import type { ApiErrorResponse } from './apiErrorHandler';
import { acknowledgeBookingRequest, getBookingRequestHeaders } from './bookingRequestClient';
import { FUNNEL_SESSION_HEADER } from './funnelEvents';

export type QuickHoldClientInput = {
    biz_id: string;
    branch_id?: string;
    service_id?: string;
    services?: { service_id: string; duration_min: number; order_index?: number }[];
    staff_id: string;
    /** «Любой мастер»: staff_id is the one listed for this time, and another free one may take the client. */
    any_staff?: boolean;
    start_at: string;
    /** The client books for someone else: the name of the person who comes. */
    visitor_name?: string;
    /** The client's own number, asked for when the account has none. */
    client_phone?: string;
    /** What the client asks for with this visit. */
    client_note?: string;
};

type QuickHoldSuccessPayload = {
    booking_id?: string;
    confirmed?: boolean;
};

type QuickHoldResponseBody =
    | ({
          ok: true;
          booking_id?: string;
          data?: QuickHoldSuccessPayload;
      } & Record<string, unknown>)
    | ApiErrorResponse;

export class QuickHoldClientError extends Error {
    status: number;
    details?: unknown;
    code?: string;

    constructor(message: string, options?: { status?: number; details?: unknown; code?: string }) {
        super(message);
        this.name = 'QuickHoldClientError';
        this.status = options?.status ?? 500;
        this.details = options?.details;
        this.code = options?.code;
    }
}

function extractBookingId(body: QuickHoldResponseBody): string | null {
    if (!body || typeof body !== 'object' || !('ok' in body) || body.ok !== true) {
        return null;
    }

    const directBookingId =
        'booking_id' in body && typeof body.booking_id === 'string'
            ? body.booking_id
            : null;
    if (directBookingId) {
        return directBookingId;
    }

    const nestedBookingId =
        body.data &&
        typeof body.data === 'object' &&
        'booking_id' in body.data &&
        typeof body.data.booking_id === 'string'
            ? body.data.booking_id
            : null;

    return nestedBookingId;
}

export async function createQuickHoldBooking(
    input: QuickHoldClientInput,
    deps: {
        fetchImpl?: typeof fetch;
        requestHeaders?: (input: object, guest: boolean) => Promise<Record<string, string>>;
        acknowledgeRequest?: typeof acknowledgeBookingRequest;
        /** The website's anonymous funnel session: the server records booking_success under it. */
        funnelSessionId?: string | null;
    } = {},
): Promise<{ bookingId: string }> {
    const fetchImpl = deps.fetchImpl ?? fetch;
    // The number is not what the attempt is about: the same visit sent again with it is the same request (as in the database).
    const { client_phone: _phone, ...request } = input;
    const attempt = bookingAttemptOf(request);
    const requestHeaders = await (deps.requestHeaders ?? getBookingRequestHeaders)(attempt, false);
    const response = await fetchImpl('/api/quick-hold', {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            ...requestHeaders,
            ...(deps.funnelSessionId ? { [FUNNEL_SESSION_HEADER]: deps.funnelSessionId } : {}),
        },
        body: JSON.stringify(input),
    });

    const body = (await response.json().catch(() => ({}))) as QuickHoldResponseBody;
    const bookingId = extractBookingId(body);

    if (!response.ok || !body || typeof body !== 'object' || !('ok' in body) || body.ok !== true) {
        const message =
            body && typeof body === 'object' && 'message' in body && typeof body.message === 'string'
                ? body.message
                : body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
                  ? body.error
                  : 'Failed to create booking';

        throw new QuickHoldClientError(message, {
            status: response.status,
            code: body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : undefined,
            details:
                body && typeof body === 'object' && 'details' in body ? body.details : undefined,
        });
    }

    const confirmed = body.data?.confirmed ?? body.confirmed;
    if (!bookingId || confirmed !== true) {
        throw new QuickHoldClientError('Booking confirmation is unavailable; retry the same request', {
            status: response.status,
            details: body,
        });
    }

    // Cleanup failure must not turn an acknowledged booking into an error. The
    // retained identity remains safe to replay if browser storage is unavailable.
    try { await (deps.acknowledgeRequest ?? acknowledgeBookingRequest)(attempt, false, requestHeaders); } catch { /* Keep the receipt identity. */ }
    return { bookingId };
}
