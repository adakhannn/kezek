import { serverAdministratorsRu } from '@/app/_components/i18n/dictionaries/serverAdministrators.ru';
import { serverAuthRu } from '@/app/_components/i18n/dictionaries/serverAuth.ru';
import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { createErrorResponse } from '@/lib/apiErrorHandler';
import type { BookingRequestIdentity } from '@/lib/bookingRequestHttp';
import { bookingCommandError, BookingSlotConflictError } from '@/lib/bookingSlotConflict';
import { logError, logWarn } from '@/lib/log';

export type BookingRpcResult ={ data: unknown; error: { message: string; code?: string } | null };
export type BookingRequestSupabasePort = {
    rpc(name: string, args: Record<string, unknown>): {
        abortSignal: (signal: AbortSignal) => PromiseLike<BookingRpcResult>;
    };
};
const BOOKING_COMMAND_DEADLINE_MS = 10_000;

/**
 * 503 answers whose transaction certainly rolled back: the command ran and PostgreSQL answered an error with a SQLSTATE
 * no rule above maps. Unlike a timeout or a missing result, nothing was booked, so a caller holding a claim (the
 * assistant's draft confirm) may release it. Not part of the HTTP answer.
 */
const FINAL_FAILURES = new WeakSet<Response>();
export function isFinalBookingFailure(response: Response): boolean {
    return FINAL_FAILURES.has(response);
}

/**
 * Whether an error says that nothing was booked under this request. Only PostgreSQL's own answer does, not a code of the API before it
 * (PGRST…) or a connection that broke. Nor a lock that was not given: the same request, sent a moment earlier, may still be running and
 * hold its receipt.
 */
const nothingBooked = (code: string | undefined) => code !== undefined && /^[0-9A-Z]{5}$/.test(code) && code !== '55P03' && !code.startsWith('08');

type Failure = readonly [error: string, message: string, status: number];

/**
 * The limits of 20261201090000_guest_booking_limits, those of an account (20261231920000) and the number a booking needs (20261231670000) as
 * public answers: the SQL code, never its text.
 * Messages in Russian: src/lib/serverMessages.ts answers them in the request language.
 */
export const BOOKING_LIMIT_FAILURES: Readonly<Record<string, Failure>> = {
    GUEST_PHONE_BUSINESS_LIMIT: ['guest_phone_business_limit', serverBookingRu['server.booking.guestPhoneBusinessLimit'], 429],
    GUEST_PHONE_DAILY_LIMIT: ['guest_phone_daily_limit', serverBookingRu['server.booking.guestPhoneDailyLimit'], 429],
    GUEST_BUSINESS_DAILY_LIMIT: ['guest_business_daily_limit', serverBookingRu['server.booking.guestBusinessDailyLimit'], 429],
    // 409, not 429: an app build that does not know these codes shows the words of a 409, and «too many requests» at a 429.
    CLIENT_BUSINESS_LIMIT: ['client_business_limit', serverBookingRu['server.booking.clientBusinessLimit'], 409],
    CLIENT_DAILY_LIMIT: ['client_daily_limit', serverBookingRu['server.booking.clientDailyLimit'], 409],
    BOOKING_TOO_FAR_AHEAD: ['booking_too_far_ahead', serverBookingRu['server.booking.tooFarAhead'], 400],
    INVALID_GUEST_PHONE: ['invalid_guest_phone', serverBookingRu['server.booking.guestPhoneInvalid'], 400],
    CLIENT_PHONE_REQUIRED: ['client_phone_required', serverBookingRu['server.booking.clientPhoneRequired'], 400],
    INVALID_CLIENT_PHONE: ['invalid_client_phone', serverBookingRu['server.booking.guestPhoneInvalid'], 400],
};

/** What an administrator or a master may not do in a booking of the business (20261231300000). */
const TEAM_FAILURES: Readonly<Record<string, Failure>> = {
    BOOKING_CLIENT_NOT_ALLOWED: ['booking_client_not_allowed', serverBookingRu['server.booking.clientNotAllowed'], 400],
    ADMINISTRATOR_PHONE_LIMIT: ['phone_limit', serverAdministratorsRu['server.administrators.ownCardPhoneLimit'], 429],
};

/**
 * This master cannot take the client at this time any more: the schedule has changed, the master has left, does not do the service now,
 * or is over the plan's limit and takes no online bookings (20261205090000). To a client all of it is a time that is gone, so the page
 * offers the free ones again. The team has its own answers below.
 */
const CLIENT_TIME_GONE: ReadonlySet<string> = new Set([
    'SCHEDULE_OUTSIDE_WORKING_HOURS', 'booking is outside effective schedule', 'staff not found or inactive',
    'STAFF_DOES_NOT_PERFORM_SERVICE', 'STAFF_NOT_BOOKABLE_ONLINE',
]);

function bookingLimitResponse(code: string, args: Record<string, unknown>) {
    const failure = BOOKING_LIMIT_FAILURES[code] ?? TEAM_FAILURES[code];
    if (!failure) return null;
    if (code === 'GUEST_BUSINESS_DAILY_LIMIT') {
        // 50 guest bookings in one day is far above a real salon's day: most likely an attack.
        const payload = args.p_payload;
        const bizId = payload && typeof payload === 'object' && 'biz_id' in payload ? String(payload.biz_id) : null;
        logWarn('BookingRequest', 'Guest booking daily limit reached for a business', { bizId });
    }
    const [error, message, status] = failure;
    return createErrorResponse(error, message, undefined, status);
}

export async function createConfirmedBooking(
    supabase: BookingRequestSupabasePort,
    identity: BookingRequestIdentity,
    input: object,
    actorId: string | null,
) {
    return executeBookingCommand(supabase, 'create_confirmed_booking', {
        p_request_id: identity.requestId, p_payload: input,
        p_guest_secret: identity.guestSecret ?? null, p_actor_id: actorId,
    });
}

export async function createInternalBookingRequest(
    supabase: BookingRequestSupabasePort, identity: BookingRequestIdentity, input: object, actorId: string,
) {
    return executeBookingCommand(supabase, 'create_internal_booking_request', {
        p_request_id: identity.requestId, p_payload: input, p_actor_id: actorId,
    });
}

/**
 * Calls an idempotent booking command within the deadline. null: the outcome is unknown (timeout or
 * transport failure); the transaction may have committed, so only the same request identity resolves it.
 */
export async function callBookingCommand(
    supabase: BookingRequestSupabasePort,
    name: string,
    args: Record<string, unknown>,
): Promise<BookingRpcResult | null> {
    // Never log the payload or guest proof, including PostgREST error details.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const controller = new AbortController();
        const deadline = new Promise<BookingRpcResult>((_resolve, reject) => {
            timer = setTimeout(() => { controller.abort(); reject(new Error('BOOKING_COMMAND_TIMEOUT')); }, BOOKING_COMMAND_DEADLINE_MS);
        });
        const pending = supabase.rpc(name, args).abortSignal(controller.signal);
        return await Promise.race([pending, deadline]);
    } catch (error) {
        // The log names the command and the failure kind only: no payload, no error text.
        logError('BookingRequest', 'Booking command outcome is unknown', {
            command: name,
            timedOut: error instanceof Error && error.message === 'BOOKING_COMMAND_TIMEOUT',
            errorName: error instanceof Error ? error.name : typeof error,
        });
        return null;
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
}

async function executeBookingCommand(supabase: BookingRequestSupabasePort, name: string, args: Record<string, unknown>) {
    const result = await callBookingCommand(supabase, name, args);
    const unknown = () => createErrorResponse('service_unavailable', serverBookingRu['server.booking.resultUnknown'], undefined, 503);
    if (!result) return unknown();
    const { data, error } = result;
    if (error) {
        const limit = bookingLimitResponse(error.message, args);
        if (limit) return limit;
        if (error.message === 'BOOKING_REQUEST_CONFLICT') {
            return createErrorResponse('booking_request_conflict', serverBookingRu['server.booking.requestConflict'], undefined, 409);
        }
        if (bookingCommandError(error) instanceof BookingSlotConflictError) {
            return createErrorResponse('booking_slot_unavailable', serverBookingRu['server.booking.rescheduleSlotTaken'], undefined, 409);
        }
        if (name === 'create_confirmed_booking' && CLIENT_TIME_GONE.has(error.message)) {
            return createErrorResponse('booking_slot_unavailable', serverBookingRu['server.booking.rescheduleTimeUnavailable'], undefined, 409);
        }
        if (error.message === 'BOOKING_AUTH_REQUIRED') {
            return createErrorResponse('auth', serverAuthRu['server.auth.signInAgain'], undefined, 401);
        }
        if (error.message === 'BUSINESS_NOT_BOOKABLE') {
            return createErrorResponse('business_not_bookable', serverBookingRu['server.booking.rescheduleBusinessNotBookable'], undefined, 403);
        }
        if (error.message === 'BOOKING_FORBIDDEN') {
            return createErrorResponse('forbidden', 'Нет доступа к созданию записи для этого сотрудника или филиала', undefined, 403);
        }
        if (error.message === 'SCHEDULE_OUTSIDE_WORKING_HOURS' || error.message === 'booking is outside effective schedule') {
            return createErrorResponse('validation', serverBookingRu['server.booking.rescheduleTimeUnavailable'], undefined, 400);
        }
        const validationMessages = [
            'INVALID_BOOKING_REQUEST', 'NO_ACTIVE_BRANCH_FOR_BIZ', 'branch not found or inactive',
            'staff not found or inactive', 'service not found or inactive', 'client_name is required', 'client_phone is required', 'User profile not found',
        ];
        if (validationMessages.includes(error.message) || error.code?.startsWith('22') || error.code === '23503') {
            return createErrorResponse('validation', serverBookingRu['server.booking.detailsChanged'], undefined, 400);
        }
        // SQLSTATE only: PostgREST messages and details may echo guest data.
        logError('BookingRequest', 'Booking command failed', { command: name, sqlState: error.code ?? null });
        if (!nothingBooked(error.code)) return unknown();
        const failed = createErrorResponse('service_unavailable', serverBookingRu['server.booking.notCreated'], undefined, 503);
        FINAL_FAILURES.add(failed);
        return failed;
    }
    if (!data || typeof data !== 'object' || !('booking_id' in data) ||
        typeof data.booking_id !== 'string' || !('confirmed' in data) || data.confirmed !== true) {
        return unknown();
    }
    // The master who got the client (20261231730000); an answer kept from before it, and the team's command, name none.
    const staffId = 'staff_id' in data && typeof data.staff_id === 'string' ? data.staff_id : undefined;
    return { bookingId: data.booking_id, confirmed: true as const, ...(staffId ? { staffId } : {}) };
}
