'use client';

import { clientBookingActions } from '@core-domain/booking';
import { formatVisitWhen } from '@shared-client/visitFormat';
import Link from 'next/link';

import { BookingSuccess } from './BookingSuccess';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { getBusinessTimezone } from '@/lib/time';
import { transliterate } from '@/lib/transliterate';

/**
 * Who opened the page:
 * - `client`: the signed-in client of the booking (manages it in «Мои записи»);
 * - `staff`: a master, manager or admin who reads it through RLS (no client hints);
 * - `guest`: anyone with the link, through the public receipt (cannot see a cabinet).
 */
export type BookingViewer = 'client' | 'staff' | 'guest';

type BookingLayoutProps = {
    services: { name_ru: string; name_ky: string | null; name_en: string | null; duration_min: number | null }[] | null;
    masterName: string;
    startAt: Date;
    endAt?: Date | null;
    status: string;
    branch?: { name: string | null; address: string | null } | null;
    promotionApplied?: Record<string, unknown> | null;
    subscriptionApplied?: Record<string, unknown> | null;
    /** businesses.tz of the booking; NULL or unknown means Asia/Bishkek (ARCH-11). */
    timeZone?: string | null;
    viewer?: BookingViewer;
    /** Opened by the booking flow right after the create: «Вы записаны» above the details. */
    created?: boolean;
    /** The salon, for the success block (not known on the guest receipt). */
    salonName?: string | null;
};

export default function BookingLayoutClient({
    services,
    masterName,
    startAt,
    endAt,
    status,
    branch,
    promotionApplied,
    subscriptionApplied,
    timeZone,
    viewer = 'guest',
    created = false,
    salonName = null,
}: BookingLayoutProps) {
    const { t, locale } = useLanguage();

    function buildServicesSummary(): { primary: string; details?: string } {
        if (!services || services.length === 0) return { primary: '—' };

        const pickName = (s: { name_ru: string; name_ky: string | null; name_en: string | null }): string => {
            if (locale === 'ky' && s.name_ky) return s.name_ky;
            if (locale === 'en' && s.name_en) return s.name_en;
            return s.name_ru;
        };
        const minutes = (value: number): string =>
            t('booking.duration.minutesValue', '{minutes} мин').replace('{minutes}', String(value));

        if (services.length === 1) {
            const s = services[0];
            const name = pickName(s);
            if (s.duration_min && s.duration_min > 0) {
                return {
                    primary: `${name} (${minutes(s.duration_min)})`,
                };
            }
            return { primary: name };
        }

        const parts: string[] = [];
        let totalDuration = 0;
        for (const s of services) {
            const name = pickName(s);
            const duration = s.duration_min && s.duration_min > 0 ? s.duration_min : null;
            if (duration) totalDuration += duration;
            parts.push(
                duration
                    ? `${name} (${minutes(duration)})`
                    : name,
            );
        }

        const primary = parts.join('; ');
        const details =
            totalDuration > 0
                ? t('booking.details.totalMinutes', 'Всего: {minutes} мин').replace('{minutes}', String(totalDuration))
                : undefined;

        return { primary, details };
    }

    const servicesSummary = buildServicesSummary();

    function getStatusLabel(status: string): { text: string; className: string } {
        const statusMap: Record<string, { textKey: string; className: string }> = {
            no_show: {
                textKey: 'booking.status.noShow',
                className: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300'
            },
            confirmed: {
                textKey: 'booking.status.confirmed',
                className: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300'
            },
            paid: {
                textKey: 'booking.status.paid',
                className: 'bg-emerald-600 text-white dark:bg-emerald-500'
            },
            hold: {
                textKey: 'booking.status.hold',
                className: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300'
            },
            cancelled: {
                textKey: 'booking.status.cancelled',
                className: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300'
            },
        };
        const s = statusMap[status] || {
            textKey: '',
            className: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-200'
        };
        const text = s.textKey ? t(s.textKey, status) : status;
        return { text, className: s.className };
    }

    const statusLabel = getStatusLabel(status);

    // Format master name with transliteration for English locale
    const formattedMasterName = locale === 'en' ? transliterate(masterName) : masterName;

    // The owner's format: «27 нояб. • 10:00–11:00» in the business zone.
    const formattedWhen = formatVisitWhen(startAt, endAt ?? null, locale, getBusinessTimezone(timeZone));

    const branchName = branch?.name?.trim() || null;
    const branchAddress = branch?.address?.trim() || null;

    // The same rules as the cabinet and the app's booking details (R25-10): the client cancels or
    // reschedules until the start; then, or for a booking with a benefit, only the business does.
    const actions = clientBookingActions({ status, startAt, promotionApplied, subscriptionApplied });
    let hint: string | null = null;
    let benefitNotice = false;
    if (viewer !== 'staff') {
        if (actions.started) {
            hint = t('booking.details.startedNotice');
        } else if (actions.canCancel) {
            if (viewer === 'client') {
                hint = actions.canReschedule ? t('booking.details.manageHint') : t('booking.details.cancelHint');
                benefitNotice = actions.rescheduleNeedsBusiness;
            } else {
                // A guest has no cabinet to manage the booking in: the salon changes it.
                hint = t('booking.contactHint');
            }
        }
    }

    const backLink = viewer === 'client'
        ? { href: '/cabinet/bookings', label: t('booking.details.backToBookings') }
        : { href: '/', label: t('booking.goHome', 'Go to home') };

    return (
        <main className="bg-gradient-to-b from-gray-50 via-white to-gray-100 dark:from-gray-950 dark:via-gray-900 dark:to-gray-950 flex justify-center px-4">
            <div className="w-full max-w-xl space-y-6 py-6 sm:py-10">
                {created ? (
                    <BookingSuccess
                        startAt={startAt}
                        endAt={endAt ?? null}
                        status={status}
                        salonName={salonName}
                        masterName={masterName}
                        timeZone={timeZone ?? null}
                    />
                ) : (
                    <h1 className="text-center text-2xl sm:text-3xl font-bold text-gray-900 dark:text-gray-50">
                        {t('booking.title')}
                    </h1>
                )}

                <section className="rounded-2xl border border-gray-200 bg-white/80 p-5 shadow-md backdrop-blur dark:border-gray-800 dark:bg-gray-900/80 space-y-4">
                    {/* After a create the status is in «Вы записаны» above. */}
                    {created ? null : (
                        <>
                            <div>
                                <div className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                                    {t('booking.status', 'Status')}
                                </div>
                                <div className="mt-1 inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold shadow-sm border border-transparent">
                                    <span className={statusLabel.className + ' rounded-full px-2 py-0.5'}>
                                        {statusLabel.text}
                                    </span>
                                </div>
                            </div>

                            <div className="h-px bg-gradient-to-r from-transparent via-gray-200 to-transparent dark:via-gray-700" />
                        </>
                    )}

                    <dl className="space-y-3 text-sm">
                        <div className="flex items-start justify-between gap-3">
                            <dt className="text-gray-500 dark:text-gray-400">
                                {t('booking.service', 'Service')}
                            </dt>
                            <dd className="font-medium text-gray-900 dark:text-gray-100 text-right">
                                <div>{servicesSummary.primary}</div>
                                {servicesSummary.details && (
                                    <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                                        {servicesSummary.details}
                                    </div>
                                )}
                            </dd>
                        </div>
                        <div className="flex items-start justify-between gap-3">
                            <dt className="text-gray-500 dark:text-gray-400">
                                {t('booking.dateTime', 'Date and time')}
                            </dt>
                            <dd className="font-medium text-gray-900 dark:text-gray-100 text-right">
                                {formattedWhen}
                            </dd>
                        </div>
                        <div className="flex items-start justify-between gap-3">
                            <dt className="text-gray-500 dark:text-gray-400">
                                {t('booking.master', 'Master')}
                            </dt>
                            <dd className="font-medium text-gray-900 dark:text-gray-100 text-right">
                                {formattedMasterName}
                            </dd>
                        </div>
                        {branchName || branchAddress ? (
                            <div className="flex items-start justify-between gap-3">
                                <dt className="text-gray-500 dark:text-gray-400">
                                    {t('booking.details.branch')}
                                </dt>
                                <dd className="font-medium text-gray-900 dark:text-gray-100 text-right">
                                    {branchName ? <div>{branchName}</div> : null}
                                    {branchAddress ? (
                                        <div className="mt-1 text-xs font-normal text-gray-500 dark:text-gray-400">
                                            {branchAddress}
                                        </div>
                                    ) : null}
                                </dd>
                            </div>
                        ) : null}
                    </dl>

                    {/* Применённая акция */}
                    {promotionApplied && typeof promotionApplied === 'object' && 'promotion_type' in promotionApplied && (
                        <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 dark:border-emerald-800 dark:bg-emerald-950/40">
                            <div className="flex items-start gap-2">
                                <svg className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mt-0.5 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                                    <path fillRule="evenodd" d="M11.3 1.046A1 1 0 0112 2v5h4a1 1 0 01.82 1.573l-7 10A1 1 0 018 18v-5H4a1 1 0 01-.82-1.573l7-10a1 1 0 011.12-.38z" clipRule="evenodd" />
                                </svg>
                                <div className="flex-1">
                                    <p className="text-xs font-medium text-emerald-900 dark:text-emerald-100 mb-1">
                                        {t('booking.promotionApplied', 'Применена акция:')}
                                    </p>
                                    <p className="text-xs text-emerald-800 dark:text-emerald-200">
                                        {String(promotionApplied.promotion_title || promotionApplied.promotion_type || '')}
                                        {('discount_percent' in promotionApplied && promotionApplied.discount_percent) ? ` — ${String(promotionApplied.discount_percent)}%` : ''}
                                        {('final_amount' in promotionApplied && promotionApplied.final_amount) ? (
                                            <span className="ml-2 font-semibold">
                                                {t('booking.finalAmount', 'Итоговая сумма:')} {String(promotionApplied.final_amount)} {t('booking.currency', 'сом')}
                                            </span>
                                        ) : null}
                                    </p>
                                </div>
                            </div>
                        </div>
                    )}

                    {hint ? (
                        <p className="mt-2 text-xs text-gray-500 dark:text-gray-400" data-testid="booking-details-hint">
                            {hint}
                        </p>
                    ) : null}
                    {benefitNotice ? (
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                            {t('booking.details.benefitRescheduleNotice')}
                        </p>
                    ) : null}
                </section>

                {/* «Вы записаны» already offers «На главную». */}
                {created && backLink.href === '/' ? null : (
                    <div className="flex justify-center">
                        <Link
                            href={backLink.href}
                            className="inline-flex items-center justify-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100 dark:hover:bg-gray-800"
                        >
                            {backLink.label}
                        </Link>
                    </div>
                )}
            </div>
        </main>
    );
}
