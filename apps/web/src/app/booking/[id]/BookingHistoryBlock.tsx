'use client';

import { bookingEventReason, bookingEventVia } from '@shared-client/bookingHistory';
import type { BookingHistoryDto, BookingHistoryEventDto } from '@shared-client/types';
import { formatVisitWhen } from '@shared-client/visitFormat';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

/** One event as two lines: what happened, then who, how and why. */
function eventNote(event: BookingHistoryEventDto, t: (key: string, fallback?: string) => string): string {
    const role = t(`booking.history.actor.${event.actor_role}`);
    const who = event.actor_name ? `${event.actor_name}, ${role}` : role;
    const via = bookingEventVia(event);
    const reason = bookingEventReason(event);
    const reasonText = reason?.kind === 'text' ? reason.text
        : reason?.kind === 'code' ? t(event.kind === 'cancel_requested' && reason.code === 'master_unavailable' ? 'booking.cancelRequest.askReason' : `booking.cancelReason.${reason.code}`)
        : reason ? t('booking.history.reasonNotStated', 'причина не указана') : null;
    return [who, via ? t(`booking.history.via.${via}`) : null, reasonText].filter(Boolean).join(' · ');
}

/** «История записи» for the team (docs/BOOKING_CANCELLATION.md): every change of the status, the time or the master. */
export function BookingHistoryBlock({ history, timeZone }: { history: BookingHistoryDto; timeZone: string }) {
    const { t, locale } = useLanguage();
    const when = (iso: string) => formatVisitWhen(iso, null, locale, timeZone);
    const change = (event: BookingHistoryEventDto): string | null => {
        if (event.kind === 'moved' && event.old_start_at && event.new_start_at) return `${when(event.old_start_at)} → ${when(event.new_start_at)}`;
        if (event.kind === 'staff_changed' && event.new_staff_name) return [event.old_staff_name, event.new_staff_name].filter(Boolean).join(' → ');
        return null;
    };
    return (
        <section className="space-y-2" aria-labelledby="booking-history-title" data-testid="booking-history">
            <h2 id="booking-history-title" className="kz-type-title text-[var(--text-primary)]">{t('booking.history.title', 'История записи')}</h2>
            <ol className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
                <li className="px-4 py-3">
                    <p className="text-[15px] text-[var(--text-primary)]">{t('booking.history.created', 'Запись создана')}</p>
                    <p className="text-sm text-[var(--text-secondary)]">{when(history.created_at)}</p>
                </li>
                {history.events.map((event) => {
                    const changed = change(event);
                    return (
                        <li key={event.id} className="px-4 py-3" data-testid="booking-history-event">
                            <p className="text-[15px] text-[var(--text-primary)]">{t(`booking.history.kind.${event.kind}`)}</p>
                            {changed ? <p className="text-sm text-[var(--text-primary)]">{changed}</p> : null}
                            <p className="break-words text-sm text-[var(--text-secondary)]">{eventNote(event, t)}</p>
                            <p className="text-sm text-[var(--text-secondary)]">{when(event.at)}</p>
                        </li>
                    );
                })}
            </ol>
        </section>
    );
}
