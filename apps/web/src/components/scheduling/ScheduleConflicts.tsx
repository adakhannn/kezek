'use client';

import { conflictServiceNames, type ScheduleConflicts } from '@shared-client/scheduleConflicts';
import { useEffect, useRef } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import Link from '@/components/ui/IntentLink';
import { formatLocalizedDate } from '@/lib/kyDateFormat';

/**
 * Client bookings that stopped a schedule change: «5 дек. • 12:00», the client, the service and a link to
 * the booking, where a manager gets the move («#move», BookingTeamActions) at once. The link opens a new tab, so the change on
 * this page is not lost. A long list shows its
 * first bookings and the full count. `message` is the server's refusal; without it, the common title.
 * `onCloseLater` offers the second way, «Закрыть и решить позже»: only where days are being closed. It stands right under
 * the title, above the list, and scrolls into view, so a phone shows it without scrolling past twenty bookings.
 */
export function ConflictList({ conflicts: { bookings, total }, timezone = 'Asia/Bishkek', message, withStaff = false, onCloseLater, busy = false }: {
    conflicts: ScheduleConflicts;
    /** Used only when the answer does not name the zone of the business. */
    timezone?: string;
    message?: string;
    /** Name the master too: the change concerns more than one. */
    withStaff?: boolean;
    onCloseLater?: () => void;
    busy?: boolean;
}) {
    const { t, locale } = useLanguage();
    const closeLaterRef = useRef<HTMLDivElement>(null);
    const offersCloseLater = Boolean(total && onCloseLater);
    // On a phone the refusal lands under the form: bring the second way into view (schedule step 6).
    useEffect(() => {
        if (offersCloseLater) closeLaterRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    }, [offersCloseLater]);
    if (!total) return null;
    return <div className="space-y-2" data-testid="schedule-conflicts">
        <AlertBanner variant="danger" compact message={onCloseLater ? t('scheduleForm.closeLaterTitle') : message || t('scheduleForm.conflictTitle')} />
        {onCloseLater && <div ref={closeLaterRef} className="space-y-2">
            <Button type="button" variant="outline" disabled={busy} isLoading={busy} onClick={onCloseLater}>{t('scheduleForm.closeLater')}</Button>
            <p className="text-sm text-[var(--text-secondary)]">{t('scheduleForm.closeLaterHint')}</p>
        </div>}
        {bookings.length > 0 && <p className="text-sm text-[var(--text-secondary)]">{t('scheduleForm.conflictMove')}</p>}
        {bookings.length > 0 && <ul className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-md)] border border-[var(--border-subtle)]">
            {bookings.map(booking => {
                const date = new Date(booking.start_at);
                const timeZone = booking.timezone ?? timezone;
                const day = formatLocalizedDate(date, locale, { day: 'numeric', month: 'short', timeZone });
                const time = formatLocalizedDate(date, locale, { hour: '2-digit', minute: '2-digit', timeZone });
                const named = Boolean(booking.client_name || booking.services.length);
                const details = [conflictServiceNames(booking, locale), withStaff ? booking.staff_name : null].filter(Boolean).join(' · ');
                return <li key={booking.id}>
                    <Link href={`/booking/${booking.id}#move`} target="_blank" rel="noopener"
                        className="flex min-h-[44px] items-center justify-between gap-3 px-3 py-2 text-sm hover:bg-[var(--surface-raised)]">
                        <span className="min-w-0">
                            <span className="block font-medium text-[var(--text-primary)]">
                                {`${day} • ${time}`}{` · ${booking.client_name ?? t(named ? 'scheduleForm.conflictClient' : 'scheduleForm.booking')}`}
                            </span>
                            {details && <span className="block break-words text-[var(--text-secondary)]">{details}</span>}
                        </span>
                        <span aria-hidden="true" className="shrink-0 text-[var(--accent-primary)]">↗</span>
                        <span className="sr-only">, {t('scheduleForm.conflictOpen')}</span>
                    </Link>
                </li>;
            })}
        </ul>}
        {total > bookings.length && <p className="text-sm text-[var(--text-secondary)]">
            {t(bookings.length ? 'scheduleForm.conflictMore' : 'scheduleForm.conflictTotal')
                .replace('{shown}', String(bookings.length)).replace('{total}', String(total))}
        </p>}
    </div>;
}
