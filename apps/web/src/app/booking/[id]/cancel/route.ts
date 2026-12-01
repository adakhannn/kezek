import {NextResponse} from 'next/server';

import { DATABASE_FAILURE_MESSAGES, publicErrorMessage } from '@/lib/apiErrorHandler';
import { bookingCancellationError } from '@/lib/bookingCancellationError';
import {logError} from '@/lib/log';
import { runServerCancelBooking } from '@/lib/serverCancelBookingService';
import { withLocalizedMessages } from '@/lib/serverMessages';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';

export const POST = withLocalizedMessages(async function POST(
    req: Request,
    {params}: { params: Promise<{ id: string }> }
) {
    const {id} = await params; // ← обязательно await

    const supabase = await createSupabaseServerClient();

    // Проверяем текущий статус брони
    const {data: booking} = await supabase
        .from('bookings')
        .select('id, status, client_id')
        .eq('id', id)
        .maybeSingle();

    try {
        const {data: {user}} = await supabase.auth.getUser();
        if (!user || !booking || booking.client_id !== user.id) {
            return NextResponse.json({ok: false, error: 'FORBIDDEN'}, {status: 403});
        }
        if (booking.status === 'cancelled') {
            return NextResponse.redirect(new URL(`/booking/${id}`, req.url));
        }

        await runServerCancelBooking(
            {
                supabase,
                clientId: user.id,
                // The status transaction enqueues the notification through the DB trigger.
            },
            id,
        );
    } catch (error) {
        const failure = bookingCancellationError(error);
        if (failure) return NextResponse.json(failure, { status: failure.status });
        logError('BookingCancel', 'Failed to cancel booking', error);
        // The raw database / library text stays in the log; the client gets a stable code (package 3B).
        return NextResponse.json({ok: false, error: 'internal', message: publicErrorMessage(error, DATABASE_FAILURE_MESSAGES.internal)}, {status: 500});
    }

    // вернём редирект обратно на карточку брони
    return NextResponse.redirect(new URL(`/booking/${id}`, req.url));
});
