import { formatInTimeZone } from 'date-fns-tz';
import { useRef, useState } from 'react';

import type { Service } from '../types';
import { fmtErr, isBookingLimitError, isSlotUnavailableError, withNetworkRetry } from '../utils';

import { getSessionId } from '@/lib/funnelEvents';
import { logDebug, logError } from '@/lib/log';
import { createQuickHoldBooking, QuickHoldClientError } from '@/lib/quickHoldClient';

type BookingFeedbackApi = {
    showError: (message: string, duration?: number) => string;
};

type UseBookingCreationParams = {
    bizId: string;
    /** The business time zone (businesses.tz) of the slot times. */
    businessTz: string;
    branchId: string;
    /** Одна или несколько услуг (комплекс); при одной вызывается hold_slot, при нескольких - hold_complex_slot */
    services: Service[];
    staffId: string;
    isAuthed: boolean;
    t: (key: string, fallback?: string) => string;
    onAuthChoiceRequest: (slotTime: Date, slotStaffId?: string) => void;
    /** The request goes out: from now on only the server knows about this time. */
    onBookingSent?: () => void;
    /** The visit is booked; its page opens next. */
    onBookingCreated?: () => void;
    /** Somebody else has taken the time: the message is already shown. */
    onSlotUnavailable?: () => void;
    /** The server knows no number of the client: the page asks for one. */
    onPhoneRequired?: () => void;
    feedback: BookingFeedbackApi;
};

/** What the client adds on the last step. */
type BookingExtras = {
    /** Someone else comes: their name. */
    visitorName?: string;
    /** The client's number when the account has none. */
    clientPhone?: string;
    /** What the client asks for with this visit. */
    clientNote?: string;
};

export function useBookingCreation(params: UseBookingCreationParams) {
    const {
        bizId,
        businessTz,
        branchId,
        services,
        staffId,
        isAuthed,
        t,
        onAuthChoiceRequest,
        onBookingSent,
        onBookingCreated,
        onSlotUnavailable,
        onPhoneRequired,
        feedback,
    } = params;
    const [loading, setLoading] = useState(false);
    const inFlight = useRef(false);

    async function createBooking(slotTime: Date, slotStaffId?: string, { visitorName, clientPhone, clientNote }: BookingExtras = {}) {
        if (inFlight.current) return;
        if (!services.length) {
            feedback.showError(
                t(
                    'booking.selectService',
                    'Пожалуйста, выберите услугу перед продолжением.',
                ),
            );
            return;
        }

        let actualStaffId: string;
        if (staffId === 'any') {
            if (!slotStaffId) {
                feedback.showError(
                    t(
                        'booking.selectMaster',
                        'Не удалось определить мастера для выбранного времени. Пожалуйста, выберите время ещё раз.',
                    ),
                );
                return;
            }
            actualStaffId = slotStaffId;
        } else {
            actualStaffId = staffId;
        }

        if (!actualStaffId) {
            feedback.showError(
                t(
                    'booking.selectMaster',
                    'Пожалуйста, выберите мастера перед продолжением.',
                ),
            );
            return;
        }

        if (!branchId) {
            feedback.showError(
                t(
                    'booking.selectBranch',
                    'Пожалуйста, выберите филиал перед продолжением.',
                ),
            );
            return;
        }

        // Resolve staff for this command without navigating the wizard mid-flight.
        // The guest auth-choice callback persists its own resolved selection.
        if (!isAuthed) {
            onAuthChoiceRequest(slotTime, actualStaffId);
            return;
        }

        inFlight.current = true;
        setLoading(true);
        onBookingSent?.();
        try {
            const startISO = formatInTimeZone(
                slotTime,
                businessTz,
                "yyyy-MM-dd'T'HH:mm:ssXXX",
            );
            const extra = {
                ...(staffId === 'any' ? { any_staff: true } : {}),
                ...(visitorName ? { visitor_name: visitorName } : {}),
                ...(clientPhone ? { client_phone: clientPhone } : {}),
                ...(clientNote ? { client_note: clientNote } : {}),
            };
            const requestBody =
                services.length === 1
                    ? {
                          biz_id: bizId,
                          branch_id: branchId,
                          service_id: services[0].id,
                          staff_id: actualStaffId,
                          start_at: startISO,
                          ...extra,
                      }
                    : {
                          biz_id: bizId,
                          branch_id: branchId,
                          staff_id: actualStaffId,
                          start_at: startISO,
                          ...extra,
                          services: services.map((service, index) => ({
                              service_id: service.id,
                              duration_min: service.duration_min,
                              order_index: index,
                          })),
                      };

            const { bookingId } = await withNetworkRetry(
                // booking_success is recorded by the server under this session (FUNNEL_SESSION_HEADER).
                () => createQuickHoldBooking(requestBody, { funnelSessionId: getSessionId() }),
                { retries: 1, delayMs: 500, scope: 'BookingFlow' },
            );

            onBookingCreated?.();
            logDebug('BookingFlow', 'Redirecting to booking page', {
                bookingId,
            });
            setTimeout(() => {
                location.href = `/booking/${bookingId}?created=1`;
            }, 200);
        } catch (e) {
            if (isSlotUnavailableError(e)) {
                feedback.showError(fmtErr(e, t));
                onSlotUnavailable?.();
                return;
            }
            if (e instanceof QuickHoldClientError && e.code === 'client_phone_required' && onPhoneRequired) {
                onPhoneRequired();
                return;
            }
            if (!isBookingLimitError(e)) {
                logError('BookingFlow', '[createBooking] unexpected error', e);
            }
            const message =
                fmtErr(e, t) ||
                t(
                    'booking.error.technical',
                    'Произошла техническая ошибка при создании бронирования. Пожалуйста, проверьте подключение к интернету и попробуйте ещё раз.',
                );
            feedback.showError(message);
        } finally {
            inFlight.current = false;
            setLoading(false);
        }
    }

    return { createBooking, loading };
}
