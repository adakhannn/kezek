import { useEffect, useState } from 'react';
import { normalizeClientNote, normalizePersonName } from '@core-domain/booking';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';

import { useBooking } from '../../contexts/BookingContext';
import { useToast } from '../../contexts/ToastContext';
import { useConfirmBooking } from '../../hooks/useConfirmBooking';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import { useLanguage } from '../../i18n';
import { getApiErrorCode, getBookingLimitMessage, getErrorMessage, getGuestCaptchaMessage, isAnswerLost } from '../../lib/errors';
import { logError } from '../../lib/log';
import { RootStackParamList } from '../../navigation/types';
import { resolveBusinessTimeZone } from '@shared-client/timezone';
import { errorHaptic } from '../../lib/haptics';
import { formatBookingDateLabel, formatBookingPrice, formatBookingWhen } from './bookingFormat';
import { showBookingDone } from './bookingFlowNavigation';
import {
    ANY_STAFF,
    buildBookingPayload,
    describePromotion,
    pickSelectedServices,
    summarizeServices,
} from './bookingSelection';
import { useBookingSessionUser } from './useBookingSessionUser';
import { useClientPhone } from './useClientPhone';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

/**
 * Step 6: the summary and the booking. Booking needs an account in the app: a guest booking needs
 * the website's captcha widget (security package 2), so a signed-out person is asked to sign in;
 * the sign-in returns to this step with the selection kept.
 */
export function useBookingStep6Confirm(navigation: NavigationProp) {
    const { bookingData, setSelectedSlot, setVisitorName, setClientPhone, setClientNote, reset } = useBooking();
    const queryClient = useQueryClient();
    const focused = useIsFocused();
    const { showToast } = useToast();
    const { isOffline } = useNetworkStatus();
    const { locale, t } = useLanguage();
    const session = useBookingSessionUser();
    const phone = useClientPhone(session.userId, false, { typed: bookingData.clientPhone, onType: setClientPhone });
    const [visitorError, setVisitorError] = useState<string | null>(null);
    /** «Кто придёт»: the typed name of someone else; null = the client comes. */
    const visitor = bookingData.visitorName == null ? null : { name: bookingData.visitorName, error: visitorError };

    const serviceIds = bookingData.serviceIds ?? (bookingData.serviceId ? [bookingData.serviceId] : []);
    const selectedServices = pickSelectedServices(bookingData.services, serviceIds);
    const selectedService = selectedServices[0];
    const total = summarizeServices(selectedServices);
    const isAnyStaff = bookingData.staffId === ANY_STAFF;
    // "Any master": the master listed for the chosen time (C4); the server may give the client to another free one.
    const bookingStaffId = isAnyStaff ? bookingData.selectedSlot?.staff_id ?? '' : bookingData.staffId;
    const selectedStaff = bookingData.staff.find((staff) => staff.id === bookingStaffId);
    const dateLabel = bookingData.selectedDate ? formatBookingDateLabel(bookingData.selectedDate, locale) : null;
    const priced = selectedServices.length > 1 ? total : selectedService;
    const priceLabel = formatBookingPrice(priced, t);
    // «500–800»: the salon's own range, so the step says who names the exact price (as the website).
    const priceIsRange = priced?.price_from != null && priced.price_to != null && priced.price_to > priced.price_from;
    // Read-only, as on the website (BookingSummary): the server applies the benefits.
    const promotionNotes = bookingData.promotions
        .filter((promotion) => promotion.branch_id === bookingData.branchId)
        .map((promotion) => describePromotion(promotion, t));

    const handleFailure = (error: Error) => {
        errorHaptic();
        if (getApiErrorCode(error) === 'booking_slot_unavailable') {
            void queryClient.invalidateQueries({ queryKey: ['slots'] });
            void queryClient.invalidateQueries({ queryKey: ['day-counts'] });
            setSelectedSlot(null);
            return;
        }
        if (getApiErrorCode(error) === 'client_phone_required') {
            phone.ask();
            return;
        }
        // A booking limit (60-day horizon …): the site's text in the app language.
        const limitMessage = getBookingLimitMessage(error, t);
        if (limitMessage) {
            showToast(limitMessage, 'error');
            return;
        }
        // Kept for safety: a session lost between the check and the request makes the server treat
        // the booking as a guest's, which needs the website captcha.
        const captchaMessage = getGuestCaptchaMessage(error, t);
        if (captchaMessage) {
            showToast(captchaMessage, 'error');
            return;
        }
        const answerLost = isOffline || isAnswerLost(error);

        logError('BookingStep6Confirm', 'Create booking failed', { message: error.message, answerLost });

        if (answerLost) {
            showToast(t('booking.confirm.noAnswer'), 'error');
            return;
        }

        // 503 of the booking itself says whether the visit may be booked already; the general text about the service does not.
        showToast(getApiErrorCode(error) === 'service_unavailable' ? error.message : getErrorMessage(error, t('booking.confirm.failed'), t), 'error');
    };

    const { createBooking, isPending } = useConfirmBooking({
        onSuccess: (bookingId, staffId) => {
            const master = bookingData.staff.find((staff) => staff.id === staffId) ?? selectedStaff;
            // «Вы записаны» replaces the wizard (client design §4.4): Back returns to where the booking
            // started, and the emptied steps are never shown again.
            navigation.dispatch(showBookingDone({
                id: bookingId,
                when: bookingData.selectedDate
                    ? formatBookingWhen(bookingData.selectedDate, bookingData.selectedSlot, resolveBusinessTimeZone(bookingData.business?.tz), locale)
                    : '',
                salon: bookingData.business?.name ?? '',
                master: master?.full_name ?? null,
            }));
            reset();
        },
        onError: handleFailure,
    });

    // The chosen time is gone: the server has just refused it, or the time step under this one read its list again and it was not
    // there. Without a time nothing can be confirmed, so the client is back at the free times of the day (as on the website).
    const timeGone = !!bookingData.business && !bookingData.selectedSlot;
    useEffect(() => {
        // Behind the sign-in: said once the client is back here. While the booking is being made: it may be the one that took the time.
        if (!timeGone || !focused || isPending) return;
        showToast(t('booking.confirm.timeGone'), 'error');
        navigation.popTo('BookingStep5Time');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [timeGone, focused, isPending]);

    const handleCreateBooking = () => {
        if (!bookingData.selectedSlot) {
            showToast(t('booking.confirm.selectTime'), 'error');
            return;
        }
        if (!bookingData.business || !bookingStaffId || selectedServices.length === 0 || !bookingData.branchId) {
            showToast(t('booking.confirm.incomplete'), 'error');
            return;
        }
        const visitorName = visitor === null ? undefined : normalizePersonName(visitor.name);
        if (visitorName === null) setVisitorError(t('booking.review.visitorInvalid'));
        const clientPhone = phone.read();
        if (visitorName === null || clientPhone === null) {
            errorHaptic();
            return;
        }
        // This step is the summary the client confirms; a second «Создать запись?» dialog only added a tap.
        setSelectedSlot({ ...bookingData.selectedSlot, sent: true });
        createBooking(buildBookingPayload({
            bizId: bookingData.business.id,
            branchId: bookingData.branchId,
            staffId: bookingStaffId,
            anyStaff: isAnyStaff,
            startAt: bookingData.selectedSlot.start_at,
            services: selectedServices,
            visitorName,
            clientPhone,
            clientNote: normalizeClientNote(bookingData.clientNote ?? '') ?? undefined,
        }));
    };

    return {
        bookingData,
        selectedService,
        selectedServices,
        totalDurationMin: total.durationMin,
        selectedStaff,
        isAnyStaff,
        dateLabel,
        priceLabel,
        priceIsRange,
        promotionNotes,
        visitor,
        changeVisitor: (name: string | null) => {
            setVisitorName(name);
            setVisitorError(null);
        },
        /** «Ваш телефон»: only for a client without a number. */
        phone: phone.field,
        phoneInput: phone.input,
        /** «Пожелание» as typed; null = the field is closed. */
        note: bookingData.clientNote ?? null,
        changeNote: setClientNote,
        handleCreateBooking,
        isOffline,
        isPending,
        /** Null while the session is read; then signed in (false) or signed out (true). */
        isSignedOut: session.ready ? !session.userId : null,
        /** The sign-in opens over this step and returns to it with the selection kept (C1). */
        signIn: () => navigation.navigate('Auth'),
    };
}
