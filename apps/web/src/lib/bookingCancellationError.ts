import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';

/**
 * Stable public errors of every cancellation (site, app, mobile). The Russian text is translated in API responses by
 * src/lib/serverMessages.ts (the server.booking.* dictionaries).
 */
export function bookingCancellationError(error: unknown): {
    ok: false;
    error: 'not_found' | 'forbidden' | 'financial_reversal_required' | 'not_cancellable' | 'booking_already_started' | 'booking_changed'
        | 'cancel_reason_invalid' | 'cancel_request_not_possible' | 'phone_mismatch';
    message: string;
    status: 400 | 403 | 404 | 409;
} | null {
    const code = error && typeof error === 'object' && 'message' in error
        ? String(error.message) : '';
    switch (code) {
        case 'BOOKING_NOT_FOUND':
            return { ok: false, error: 'not_found', status: 404, message: 'Запись не найдена' };
        case 'BOOKING_FORBIDDEN':
            return { ok: false, error: 'forbidden', status: 403, message: 'Нет доступа к отмене этой записи' };
        case 'BOOKING_FINANCIAL_REVERSAL_REQUIRED':
            return { ok: false, error: 'financial_reversal_required', status: 409,
                message: 'Запись оплачена, учтена в смене или использует списанную льготу. Обратитесь в организацию для финансового возврата перед отменой.' };
        case 'BOOKING_STATUS_NOT_CANCELLABLE':
            return { ok: false, error: 'not_cancellable', status: 409, message: 'Запись в этом статусе нельзя отменить' };
        // R25-10: the client cancels only before the start; from then on the business decides.
        case 'BOOKING_ALREADY_STARTED':
            return { ok: false, error: 'booking_already_started', status: 409,
                message: 'Запись уже началась. Отменить её теперь может только организация.' };
        case 'BOOKING_CHANGED':
            return { ok: false, error: 'booking_changed', status: 409, message: 'Запись изменилась. Обновите её перед повторной отменой.' };
        // 20270102130000: a review says that the client was there.
        case 'BOOKING_HAS_REVIEW':
            return { ok: false, error: 'not_cancellable', status: 409, message: serverBookingRu['server.booking.cancelHasReview'] };
        // A master, while the owner lets masters cancel: before the start, and never without a reason.
        case 'BOOKING_REASON_INVALID':
            return { ok: false, error: 'cancel_reason_invalid', status: 400, message: serverBookingRu['server.booking.cancelReasonInvalid'] };
        case 'CANCEL_REQUEST_NOT_POSSIBLE':
            return { ok: false, error: 'cancel_request_not_possible', status: 409, message: serverBookingRu['server.booking.cancelRequestNotPossible'] };
        // A guest on the page of the booking: the last four digits of the phone (cancel_booking_by_guest).
        case 'BOOKING_PHONE_MISMATCH':
            return { ok: false, error: 'phone_mismatch', status: 409, message: serverBookingRu['server.booking.phoneMismatch'] };
        default:
            return null;
    }
}
