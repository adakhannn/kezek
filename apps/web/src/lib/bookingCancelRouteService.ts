import type { CancelReason } from '@core-domain/booking';
import type { SupabaseClient } from '@supabase/supabase-js';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { getBizContextForManagers } from '@/lib/authBiz';
import { checkBookingBelongsToBusiness } from '@/lib/authCheck';
import { bookingCancellationError } from '@/lib/bookingCancellationError';
import { readBookingHistory } from '@/lib/bookingHistoryService';
import { dispatchBookingNotification } from '@/lib/bookingNotificationDispatch';
import { runServerCancelBooking } from '@/lib/serverCancelBookingService';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbRpcClient } from '@/lib/supabaseTypes';

type BookingRow = {
    id: string;
    client_id: string | null;
    biz_id: string | null;
    status: string | null;
};

type CancelFailure = {
    ok: false;
    status: 400 | 403 | 404;
    error: 'forbidden' | 'not_found' | 'cancel_reason_required';
    message: string;
};

type CancelSuccess = {
    ok: true;
    alreadyCancelled?: boolean;
};

export type BookingCancelRouteResult = CancelFailure | CancelSuccess | NonNullable<ReturnType<typeof bookingCancellationError>>;

export async function runBookingCancelRoute({
    supabase,
    bookingId,
    isBusinessManager,
    reason = null,
    reasonRequired = false,
}: {
    supabase: SupabaseClient;
    bookingId: string;
    /**
     * The management check of a caller without the website's business context (the app's Bearer
     * token): true when the user manages the booking's business. Absent: the cookie context decides.
     */
    isBusinessManager?: (userId: string, bizId: string) => Promise<boolean>;
    /** Why the business cancels; a client cancelling their own booking needs none, and it is not read. */
    reason?: CancelReason | null;
    reasonRequired?: boolean;
}): Promise<BookingCancelRouteResult> {
    const { data: auth } = await supabase.auth.getUser();
    const user = auth.user;
    if (!user) return forbidden();

    // Not with the caller's session: an administrator of the branch has no policy on bookings, and must not have one (it would open
    // numbers and sums over REST). Nothing of this row is told before the checks below.
    const { data: booking, error: readError } = await getServiceClient()
        .from('bookings')
        .select('id, client_id, biz_id, status')
        .eq('id', bookingId)
        .maybeSingle<BookingRow>();
    if (readError) throw readError;
    if (!booking) return notFound();

    const isClientOwner = booking.client_id === user.id;
    let needsReason = reasonRequired;
    if (!isClientOwner) {
        const hasManagerAccess = isBusinessManager
            ? Boolean(booking.biz_id) && await isBusinessManager(user.id, String(booking.biz_id))
            : await canManagerCancelBooking(bookingId);
        if (!hasManagerAccess) {
            // The booking's own master while the owner lets masters cancel, or the branch's admin: the database says who.
            const history = await readBookingHistory(getServiceClient(), bookingId, user.id);
            // Somebody else's booking answers like one that does not exist.
            if (!history || !booking.biz_id) return notFound();
            if (booking.status !== 'cancelled' && !history.actions?.can_cancel) return forbidden();
            needsReason = true;
        }
    }

    if (booking.status === 'cancelled') {
        return {
            ok: true,
            alreadyCancelled: true,
        };
    }

    if (!isClientOwner) return cancelByBusiness({ bookingId, bizId: booking.biz_id, actorId: user.id, reason, reasonRequired: needsReason });

    try {
        await runServerCancelBooking(
            {
                supabase,
                clientId: user.id,
                notify: async ({ bookingId: id, type }) => {
                    await dispatchBookingNotification(supabase, id, type);
                },
            },
            bookingId,
        );
    } catch (error) {
        const failure = bookingCancellationError(error);
        if (failure) return failure;
        throw error;
    }

    return { ok: true };
}

/**
 * The business cancels through cancel_booking_by_business (20261231160000): the command checks the actor and the reason
 * again and writes both to the booking's history. The status change itself queues the messages (DB trigger).
 */
export async function cancelByBusiness({ bookingId, bizId, actorId, reason, reasonRequired, db = getServiceClient() }: {
    bookingId: string; bizId: string | null; actorId: string; reason: CancelReason | null; reasonRequired: boolean;
    /** The reception desk sends its commands through a client of its own (lib/reception/access.ts). */
    db?: DbRpcClient;
}): Promise<BookingCancelRouteResult> {
    if (!bizId) return forbidden();
    if (!reason && reasonRequired) {
        return { ok: false, status: 400, error: 'cancel_reason_required', message: serverBookingRu['server.booking.cancelReasonRequired'] };
    }
    const { data, error } = await db.rpc('cancel_booking_by_business', {
        p_booking_id: bookingId, p_biz_id: bizId, p_actor_id: actorId,
        ...(reason ? { p_reason_code: reason.reason_code } : {}),
        ...(reason?.reason_text ? { p_reason_text: reason.reason_text } : {}),
    });
    if (error) {
        const failure = bookingCancellationError(error);
        if (failure) return failure;
        throw error;
    }
    return (data as { already_cancelled?: unknown } | null)?.already_cancelled === true ? { ok: true, alreadyCancelled: true } : { ok: true };
}

function notFound(): CancelFailure {
    return { ok: false, status: 404, error: 'not_found', message: 'Бронирование не найдено' };
}

function forbidden(): CancelFailure {
    return {
        ok: false,
        status: 403,
        error: 'forbidden',
        message: 'Доступ запрещен',
    };
}

async function canManagerCancelBooking(bookingId: string): Promise<boolean> {
    try {
        const { bizId } = await getBizContextForManagers();
        const check = await checkBookingBelongsToBusiness(bookingId, bizId);
        return check.belongs;
    } catch {
        return false;
    }
}
