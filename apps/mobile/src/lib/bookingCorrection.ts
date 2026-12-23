import type { BookingCorrectionRequestDto, BookingCorrectionResultDto } from '@shared-client/types';

import { apiRequest } from './api';

/** The question what a correction would change; never kept, a shift may change any minute. */
export const BOOKING_CORRECTION_ROOT = 'booking-correction';

/**
 * «Исправить статус» of a finished visit (docs/FINANCE_RULES.md) through the website's route: what would change, or the correction
 * itself with `apply`. No request key: the same correction sent twice finds the status already there and changes nothing.
 */
export async function requestBookingCorrection(bookingId: string, body: BookingCorrectionRequestDto): Promise<BookingCorrectionResultDto> {
    const response = await apiRequest<{ ok?: boolean; data?: BookingCorrectionResultDto }>(`/api/bookings/${encodeURIComponent(bookingId)}/correct-status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    if (!response?.ok || !response.data) throw new Error('Unexpected booking correction response');
    return response.data;
}
