import { useQuery, type QueryClient } from '@tanstack/react-query';
import type { CancelReason } from '@core-domain/booking';
import { requestReasonLabel } from '@shared-client/bookingHistory';
import type { BookingCancelReasonCode, BookingCancelRequestRowDto } from '@shared-client/types';

import type { Translate } from '../i18n';
import { apiRequest } from '../lib/api';

/*
 * «Не смогу принять» (docs/BOOKING_CANCELLATION.md), as on the website: the master asks or takes it back, a manager
 * declines or accepts (accepted = cancelled with a reason), through the same routes.
 */
export type CancelRequestStep =
    | ({ action: 'request' } & CancelReason)
    | { action: 'withdraw' }
    | { action: 'decline'; request_id: string }
    | ({ action: 'accept'; request_id: string } & CancelReason);

const post = (bookingId: string, path: 'cancel' | 'cancel-request', body: CancelRequestStep | CancelReason) =>
    apiRequest(`/api/bookings/${encodeURIComponent(bookingId)}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });

export const sendCancelRequestStep = (bookingId: string, step: CancelRequestStep) => post(bookingId, 'cancel-request', step);
export const cancelTeamBooking = (bookingId: string, reason: CancelReason) => post(bookingId, 'cancel', reason);

export const openCancelRequestsKey = (bizId: string) => ['cancel-requests', bizId] as const;

async function fetchOpenCancelRequests(bizId: string): Promise<BookingCancelRequestRowDto[]> {
    const response = await apiRequest<{ ok?: boolean; requests?: BookingCancelRequestRowDto[] }>(`/api/bookings/cancel-requests?biz_id=${encodeURIComponent(bizId)}`);
    return response?.ok && Array.isArray(response.requests) ? response.requests : [];
}

/**
 * The open requests of a business: all of them for a manager, their own for a master. Empty while it loads and when it
 * cannot be read (an older server): the same requests are in the messages and on the booking itself.
 */
export function useOpenCancelRequests(bizId: string | null | undefined): BookingCancelRequestRowDto[] {
    const { data } = useQuery({
        queryKey: openCancelRequestsKey(bizId ?? ''),
        queryFn: () => fetchOpenCancelRequests(bizId!),
        enabled: !!bizId,
        retry: 1,
    });
    return data ?? [];
}

/** Every screen that shows the booking or its request reads it again. */
export function refreshAfterCancelRequest(queryClient: QueryClient, bookingId: string): void {
    for (const queryKey of [
        ['booking-history', bookingId], ['booking', bookingId], ['cancel-requests'], ['bookings-to-decide'], ['staff-bookings'],
        ['manage-booking-details'], ['manage-bookings-list'], ['manage-calendar-day'], ['manager-bookings'],
    ]) void queryClient.invalidateQueries({ queryKey });
}

/** The reason of a request in the reader's language; the master's own words when they typed them. */
export function cancelRequestReason(request: { reason_code: BookingCancelReasonCode; reason_text: string | null }, t: Translate): string {
    const label = requestReasonLabel(request);
    if (label.kind === 'text') return label.text;
    return label.kind === 'busy' ? t('cancelRequest.askReason') : t(`cancelReason.${label.code}`);
}
