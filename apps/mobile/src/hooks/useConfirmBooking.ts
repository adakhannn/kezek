/**
 * Хук создания брони через API quick-hold (мобильный флоу бронирования).
 * Вынес из BookingStep6Confirm для переиспользования и разделения слоёв.
 */

import { ApiError } from '@shared-client/api';
import { bookingAttemptOf } from '@shared-client/bookingAttempt';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLanguage, type Translate } from '../i18n';
import { apiRequest } from '../lib/api';
import { acknowledgeBookingRequest, getBookingRequestKey } from '../lib/bookingRequest';
import { supabase } from '../lib/supabase';
import { invalidateBookingEverywhere } from '../lib/bookingQueryKeys';
import type { BookingRequestPayload } from '../screens/booking/bookingSelection';

/** One service as service_id, several as services[] (C3, same body as the website). */
export type ConfirmBookingParams = BookingRequestPayload;

export type ConfirmBookingResponse = {
    booking_id: string;
    confirmed?: boolean;
    /** The master who got the client; with «Любой мастер» not always the one of the request. */
    staff_id?: string;
};

type QuickHoldApiResponse = Partial<ConfirmBookingResponse> & { data?: Partial<ConfirmBookingResponse> };

async function createBooking(params: ConfirmBookingParams, t: Translate): Promise<ConfirmBookingResponse> {
    // The request identity belongs to this account, never to the previous one on the device.
    const {
        data: { session },
    } = await supabase.auth.getSession();
    const userId = session?.user?.id;
    if (!userId) throw new Error(t('cabinet.error.sessionExpired'));
    // The number is not what the attempt is about: the same visit sent again with it is the same request (as in the database).
    const { client_phone: _phone, ...request } = params;
    const attempt = bookingAttemptOf(request);
    const requestId = await getBookingRequestKey(userId, attempt);
    const response = await apiRequest<QuickHoldApiResponse>('/api/quick-hold', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestId },
        body: JSON.stringify(params),
    });

    const confirmed = normalizeConfirmBookingResponse(response, t);
    // A storage failure keeps the safe replay identity; it must not report a
    // failed booking after the server's confirmed response has been received.
    try { await acknowledgeBookingRequest(userId, attempt, requestId); } catch { /* Keep the receipt identity. */ }
    return confirmed;
}

function normalizeConfirmBookingResponse(response: QuickHoldApiResponse, t: Translate): ConfirmBookingResponse {
    const bookingId = response.data?.booking_id ?? response.booking_id;

    if (!bookingId || (response.data?.confirmed ?? response.confirmed) !== true) {
        // Nothing about the visit in the answer: whether it is booked is not known, the same request answers it.
        throw new ApiError(t('booking.confirm.noAnswer'));
    }

    return {
        booking_id: bookingId,
        confirmed: response.data?.confirmed ?? response.confirmed,
        staff_id: response.data?.staff_id ?? response.staff_id,
    };
}

export type UseConfirmBookingOptions = {
    /** staffId: the master who got the client, when the server named them. */
    onSuccess?: (bookingId: string, staffId?: string) => void;
    onError?: (error: Error) => void;
};

export function useConfirmBooking(options: UseConfirmBookingOptions = {}) {
    const { onSuccess, onError } = options;
    const queryClient = useQueryClient();
    const { t } = useLanguage();

    const mutation = useMutation({
        mutationFn: (params: ConfirmBookingParams) => createBooking(params, t),
        onSuccess: (data, params) => {
            // The number went to the empty profile as well.
            if (params.client_phone) void queryClient.invalidateQueries({ queryKey: ['profile'] });
            // Home «Следующий визит», the cabinet lists (staleTime 5 min) and the slot grid must
            // show the new booking at once, as cancellation already does (MOB-04, M1).
            void invalidateBookingEverywhere(queryClient);
            onSuccess?.(data.booking_id, data.staff_id);
        },
        onError: (error: Error) => {
            onError?.(error);
        },
    });

    return {
        createBooking: mutation.mutate,
        createBookingAsync: mutation.mutateAsync,
        isPending: mutation.isPending,
        error: mutation.error,
        isError: mutation.isError,
    };
}
