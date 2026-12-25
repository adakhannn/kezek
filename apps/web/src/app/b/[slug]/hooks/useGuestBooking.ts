import { phoneToSend } from '@shared-client/phoneInput';
import { formatInTimeZone } from 'date-fns-tz';
import { useRef, useState } from 'react';

import type { Service } from '../types';
import { fmtErr, isBookingLimitError, isCaptchaError, isSlotUnavailableError, withNetworkRetry } from '../utils';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { getTurnstileSiteKey } from '@/components/TurnstileWidget';
import { getSessionId } from '@/lib/funnelEvents';
import { logDebug, logError } from '@/lib/log';
import { createGuestBookingRequest } from '@/lib/quickBookGuestClient';
import { validateName, validatePhone } from '@/lib/validation';

type BookingFeedbackApi = {
    showError: (message: string, duration?: number) => string;
};

type GuestBookingForm = {
    client_name: string;
    client_phone: string;
};

type UseGuestBookingParams = {
    bizId: string;
    /** The business time zone (businesses.tz) of the slot times. */
    businessTz: string;
    services: Service[];
    staffId: string;
    branchId: string;
    /** What the guest asks for with this visit, as it is sent. */
    clientNote?: string;
    t: (key: string, fallback?: string) => string;
    /** The request goes out: from now on only the server knows about this time. */
    onBookingSent?: () => void;
    /** The visit is booked; its page opens next. */
    onBookingCreated?: () => void;
    /** Somebody else has taken the time: the message is already shown and the form is closed. */
    onSlotUnavailable?: () => void;
    feedback: BookingFeedbackApi;
};

export function useGuestBooking(params: UseGuestBookingParams) {
    const { bizId, businessTz, services, staffId, branchId, clientNote, t, onBookingSent, onBookingCreated, onSlotUnavailable, feedback } = params;
    const { locale } = useLanguage();

    const [modalOpen, setModalOpen] = useState(false);
    const [slotTime, setSlotTime] = useState<Date | null>(null);
    const [slotStaffId, setSlotStaffId] = useState<string | null>(null);
    const [form, setForm] = useState<GuestBookingForm>({
        client_name: '',
        client_phone: '',
    });
    const [loading, setLoading] = useState(false);
    const inFlight = useRef(false);
    // Security package 2: with a Turnstile site key the guest form needs a widget token to submit.
    const captchaRequired = Boolean(getTurnstileSiteKey());
    const [captchaToken, setCaptchaToken] = useState<string | null>(null);
    const [captchaResetKey, setCaptchaResetKey] = useState(0);

    function openModal(nextSlotTime: Date, nextSlotStaffId?: string) {
        logDebug('GuestBooking', 'Opening modal', {
            slotTime: nextSlotTime,
            slotStaffId: nextSlotStaffId,
            currentStaffId: staffId,
        });
        setSlotTime(nextSlotTime);
        setSlotStaffId(nextSlotStaffId || null);
        setModalOpen(true);
    }

    function closeModal() {
        setModalOpen(false);
        setForm({ client_name: '', client_phone: '' });
        setSlotTime(null);
        setSlotStaffId(null);
        setCaptchaToken(null);
    }

    /** Closes the form and keeps the name and the number for another time. */
    function hide() {
        setModalOpen(false);
    }

    async function createGuestBooking() {
        if (inFlight.current) return;
        logDebug('GuestBooking', 'createGuestBooking called', {
            staffId,
            slotStaffId,
            branchId,
            servicesCount: services.length,
            slotTime,
        });

        let actualStaffId: string;
        if (staffId === 'any') {
            if (!slotStaffId) {
                logError('GuestBooking', 'slotStaffId is missing for "any" master', {
                    staffId,
                    slotStaffId,
                });
                feedback.showError(
                    t(
                        'booking.guest.missingStaffId',
                        'Не удалось определить мастера для выбранного времени. Пожалуйста, выберите время ещё раз.',
                    ),
                );
                return;
            }
            actualStaffId = slotStaffId;
        } else {
            actualStaffId = staffId;
        }

        logDebug('GuestBooking', 'Determined actualStaffId', {
            actualStaffId,
            wasAny: staffId === 'any',
        });

        if (!services.length || !actualStaffId || !branchId || !slotTime) {
            // Nouns for the list; the booking.select* keys are imperative button labels.
            const missingFields: string[] = [];
            if (!services.length) {
                missingFields.push(t('booking.guest.missingField.service', 'услуга'));
            }
            if (!actualStaffId) {
                missingFields.push(t('booking.guest.missingField.master', 'мастер'));
            }
            if (!branchId) {
                missingFields.push(t('booking.guest.missingField.branch', 'филиал'));
            }
            if (!slotTime) {
                missingFields.push(t('booking.guest.missingField.time', 'время'));
            }

            const missingLabel = t('booking.guest.missingFields', 'Не выбрано');
            feedback.showError(
                t(
                    'booking.guest.missingData',
                    'Данные для бронирования неполные. Пожалуйста, выберите филиал, мастера, услугу и время.',
                ) +
                    (missingFields.length > 0
                        ? `\n${missingLabel}: ${missingFields.join(', ')}`
                        : ''),
            );
            return;
        }

        const name = form.client_name.trim();
        const phone = phoneToSend(form.client_phone);

        const nameValidation = validateName(name, true);
        if (!nameValidation.valid) {
            feedback.showError(
                name
                    ? t('booking.guest.nameInvalid', 'Введите имя длиной от 2 до 100 символов.')
                    : t('booking.guest.nameRequired', 'Введите ваше имя.'),
            );
            return;
        }

        const phoneValidation = validatePhone(phone, true);
        if (!phoneValidation.valid) {
            feedback.showError(
                phone
                    ? t('booking.guest.phoneInvalid', 'Введите 9 цифр после +996. Номер другой страны начните с «+».')
                    : t('booking.guest.phoneRequired', 'Введите номер телефона.'),
            );
            return;
        }

        if (captchaRequired && !captchaToken) {
            feedback.showError(t('booking.guest.captchaHint'));
            return;
        }

        inFlight.current = true;
        setLoading(true);
        try {
            const startISO = formatInTimeZone(
                slotTime,
                businessTz,
                "yyyy-MM-dd'T'HH:mm:ssXXX",
            );

            logDebug('GuestBooking', 'Formatted start_at', {
                startISO,
                slotTime: slotTime.toISOString(),
                timezone: businessTz,
            });

            if (!bizId || !branchId || !actualStaffId) {
                const missing = [];
                if (!bizId) {
                    missing.push('biz_id');
                }
                if (!branchId) {
                    missing.push('branch_id');
                }
                if (!actualStaffId) {
                    missing.push('staff_id');
                }
                logError('GuestBooking', 'Missing required fields', {
                    missing,
                    bizId,
                    branchId,
                    staffId: actualStaffId,
                });
                feedback.showError(
                    t(
                        'booking.guest.missingData',
                        'Данные для бронирования неполные. Пожалуйста, выберите филиал, мастера, услугу и время.',
                    ) + '\n' + t('booking.guest.missingIds', 'Отсутствуют: {fields}').replace('{fields}', missing.join(', ')),
                );
                return;
            }

            const common = {
                biz_id: bizId,
                branch_id: branchId,
                staff_id: actualStaffId,
                ...(staffId === 'any' ? { any_staff: true } : {}),
                start_at: startISO,
                client_name: name,
                client_phone: phone,
                ...(clientNote ? { client_note: clientNote } : {}),
            };
            const requestBody =
                services.length === 1
                    ? { ...common, service_id: services[0].id }
                    : {
                          ...common,
                          services: services.map((service, index) => ({
                              service_id: service.id,
                              duration_min: service.duration_min,
                              order_index: index,
                          })),
                      };

            logDebug('GuestBooking', 'Sending booking request');
            onBookingSent?.();

            const { bookingId } = await withNetworkRetry(
                // booking_success is recorded by the server under this session (FUNNEL_SESSION_HEADER).
                () => createGuestBookingRequest(requestBody, { captchaToken, funnelSessionId: getSessionId(), locale }),
                { retries: 1, delayMs: 700, scope: 'GuestBooking' },
            );

            onBookingCreated?.();
            closeModal();

            logDebug('GuestBooking', 'Redirecting to booking page', { bookingId });
            setTimeout(() => {
                location.href = `/booking/${bookingId}?created=1`;
            }, 200);
        } catch (e) {
            if (captchaRequired) {
                // A Turnstile token is single-use: the next attempt needs a fresh one.
                setCaptchaToken(null);
                setCaptchaResetKey((key) => key + 1);
            }
            if (isSlotUnavailableError(e)) {
                // Another time is needed; the name and the number stay for it.
                hide();
                feedback.showError(fmtErr(e, t));
                onSlotUnavailable?.();
                return;
            }
            if (!isBookingLimitError(e) && !isCaptchaError(e)) {
                logError('GuestBooking', '[createGuestBooking] unexpected error', e);
            }
            const message =
                fmtErr(e, t) ||
                t(
                    'booking.guest.error.technical',
                    'Произошла техническая ошибка при создании бронирования. Пожалуйста, проверьте подключение к интернету и попробуйте ещё раз.',
                );

            feedback.showError(message);
        } finally {
            inFlight.current = false;
            setLoading(false);
        }
    }

    return {
        modalOpen,
        slotTime,
        form,
        loading,
        openModal,
        closeModal,
        hide,
        setForm,
        createGuestBooking,
        captchaRequired,
        captchaToken,
        setCaptchaToken,
        captchaResetKey,
    };
}
