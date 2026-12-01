/**
 * The Turnstile gate of the public guest booking (POST /api/quick-book-guest, security package 2).
 *
 * - OFF (no TURNSTILE_SECRET_KEY): nothing is checked, nothing is read.
 * - A retry of a request id the booking command already answered for this guest is let through
 *   WITHOUT a token: create_confirmed_booking returns the stored receipt, and a Turnstile token is
 *   single-use (a lost answer must not turn into a captcha error).
 * - New request: the token (X-Turnstile-Token) is required and verified with Cloudflare.
 * - Cloudflare unreachable / 5xx / timeout / our own configuration error: fail OPEN with a warning.
 *   The database guest limits (2 future per phone and business, 3 per phone a day, 50 per business
 *   a day) still bound what an unverified request can do.
 *
 * Signed-in clients, staff and owners never reach this path (they book through /api/quick-hold).
 */
import { createHash } from 'node:crypto';

import type { NextResponse } from 'next/server';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { createErrorResponse } from '@/lib/apiErrorHandler';
import type { BookingRequestIdentity } from '@/lib/bookingRequestHttp';
import { logWarn } from '@/lib/log';
import { getTrustedRateLimitIdentifier } from '@/lib/rateLimit';
import {
    getTurnstileAllowedHostnames,
    getTurnstileSecretKey,
    TURNSTILE_TOKEN_HEADER,
    turnstileIdempotencyKey,
    verifyTurnstileToken,
    type VerifyTurnstileOptions,
    type TurnstileVerdict,
} from '@/lib/turnstile';

export const GUEST_BOOKING_CAPTCHA_ACTION = 'guest_booking';

/** The stored receipt of a booking request, or null when there is none (read with the service role). */
export type BookingReceipt = { caller_hash: string; response: unknown };
export type BookingReceiptReader = (requestId: string) => Promise<BookingReceipt | null>;

export type GuestBookingCaptchaDeps = {
    secret?: string | null;
    readReceipt: BookingReceiptReader;
    verify?: (options: VerifyTurnstileOptions) => Promise<TurnstileVerdict>;
};

/** The caller hash create_confirmed_booking stores for a guest (sha256 of 'guest:' || secret). */
function guestCallerHash(guestSecret: string): string {
    return createHash('sha256').update(`guest:${guestSecret}`, 'utf8').digest('hex');
}

/** True when this guest's request id already holds a final answer that a retry will replay. */
async function hasAnsweredReceipt(readReceipt: BookingReceiptReader, identity: BookingRequestIdentity): Promise<boolean> {
    if (!identity.guestSecret) return false;
    try {
        const receipt = await readReceipt(identity.requestId);
        return Boolean(receipt && receipt.response != null && receipt.caller_hash === guestCallerHash(identity.guestSecret));
    } catch {
        // Unknown: treat the request as new and ask for a token.
        return false;
    }
}

function captchaFailure(error: 'captcha_required' | 'captcha_failed') {
    const message = error === 'captcha_required'
        ? serverBookingRu['server.booking.captchaRequired']
        : serverBookingRu['server.booking.captchaFailed'];
    return createErrorResponse(error, message, undefined, 400);
}

/** null: the request may proceed to the booking command; otherwise the 400 answer to return. */
export async function checkGuestBookingCaptcha(
    req: Request,
    identity: BookingRequestIdentity,
    deps: GuestBookingCaptchaDeps,
): Promise<NextResponse | null> {
    const secret = deps.secret === undefined ? getTurnstileSecretKey() : deps.secret;
    if (!secret) return null;

    if (await hasAnsweredReceipt(deps.readReceipt, identity)) return null;

    const token = req.headers.get(TURNSTILE_TOKEN_HEADER)?.trim();
    if (!token) return captchaFailure('captcha_required');

    const verdict = await (deps.verify ?? verifyTurnstileToken)({
        token,
        secret,
        expectedAction: GUEST_BOOKING_CAPTCHA_ACTION,
        allowedHostnames: getTurnstileAllowedHostnames(req),
        remoteIp: getTrustedRateLimitIdentifier(req),
        idempotencyKey: turnstileIdempotencyKey(identity.requestId, token),
    });
    if (verdict.outcome === 'pass') return null;
    if (verdict.outcome === 'unavailable') {
        // Fail open: the DB guest limits still apply. The warning reaches Sentry through the logger.
        logWarn('GuestBookingCaptcha', 'Turnstile verification unavailable; guest booking allowed (fail-open)', {
            reason: verdict.reason,
        });
        return null;
    }
    return captchaFailure('captcha_failed');
}
