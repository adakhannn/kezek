'use client';

import { conflictServiceNames, type BookingToDecide, type BookingsToDecide } from '@shared-client/scheduleConflicts';
import { formatVisitWhen } from '@shared-client/visitFormat';

import { useBookingsToDecide } from './useBookingsToDecide';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import Link from '@/components/ui/IntentLink';

const ACTION = 'inline-flex min-h-11 items-center rounded-[var(--radius-control)] px-3 text-sm font-semibold hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

/**
 * «Нужно решить»: clients booked on days their master does not work, left there by «Закрыть и решить позже»
 * (docs/EXPLICIT_STAFF_SCHEDULES.md). Red, at the top of the pages a manager opens first; absent when there is nothing to
 * decide. Each row opens the booking, the move or the cancellation there.
 */
export function BookingsToDecidePanel({ bizId, staffId, timeZone = 'Asia/Bishkek' }: { bizId: string; staffId?: string; timeZone?: string }) {
    return <BookingsToDecideList list={useBookingsToDecide(bizId, staffId)} staffId={staffId} timeZone={timeZone} />;
}

/** The red block of a list read elsewhere: «График» reads it once for the block and the outlined cells. */
export function BookingsToDecideList({ list: { bookings, total }, staffId, timeZone = 'Asia/Bishkek' }: { list: BookingsToDecide; staffId?: string; timeZone?: string }) {
    const { t, locale } = useLanguage();
    if (total === 0) return null;

    const note = (booking: BookingToDecide) => [
        booking.client_name ?? t('booking.toDecide.client'), conflictServiceNames(booking, locale), staffId ? null : booking.staff_name,
        booking.queue ? t('booking.toDecide.queue') : null,
    ].filter(Boolean).join(' · ');

    return (
        <section
            className="space-y-3 rounded-[var(--radius-card)] border border-[color:color-mix(in_srgb,var(--status-danger)_40%,transparent)] bg-[var(--status-danger-soft)] p-4"
            aria-labelledby="bookings-to-decide-title"
            data-testid="bookings-to-decide"
        >
            <div className="space-y-1">
                <h2 id="bookings-to-decide-title" className="type-section-title text-[var(--status-danger)]">{t('booking.toDecide.title')} ({total})</h2>
                <p className="text-sm text-[var(--text-primary)]">{t('booking.toDecide.hint')}</p>
            </div>
            <ul className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-control)] border border-[var(--border-default)] bg-[var(--surface-card)]">
                {bookings.map((booking) => {
                    const when = formatVisitWhen(booking.start_at, booking.end_at, locale, booking.timezone ?? timeZone);
                    const href = `/booking/${booking.id}`;
                    return (
                        <li key={booking.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between" data-testid="booking-to-decide">
                            <Link href={href} className="block min-w-0 flex-1 px-4 py-3 hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
                                <span className="block text-[15px] font-medium text-[var(--text-primary)]">{when}</span>
                                <span className="block break-words text-sm text-[var(--text-secondary)]">{note(booking)}</span>
                            </Link>
                            {booking.queue ? null : (
                                <div className="flex shrink-0 gap-1 px-1 pb-2 sm:py-2 sm:pr-2">
                                    {booking.can_move ? (
                                        <Link href={`${href}#move`} aria-label={`${t('booking.toDecide.move')}: ${when}`} className={`${ACTION} text-[var(--accent-primary)]`}>{t('booking.toDecide.move')}</Link>
                                    ) : null}
                                    <Link href={`${href}#cancel`} aria-label={`${t('booking.toDecide.cancel')}: ${when}`} className={`${ACTION} text-[var(--status-danger)]`}>{t('booking.toDecide.cancel')}</Link>
                                </div>
                            )}
                        </li>
                    );
                })}
            </ul>
            {total > bookings.length ? (
                <p className="text-sm text-[var(--text-primary)]">
                    {t('booking.toDecide.more').replace('{shown}', String(bookings.length)).replace('{total}', String(total))}
                </p>
            ) : null}
        </section>
    );
}
