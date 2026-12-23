'use client';

import { bookingActorRole, bookingEventReason, bookingEventVia } from '@shared-client/bookingHistory';
import type { BookingHistoryDto, BookingHistoryEventDto } from '@shared-client/types';
import { formatVisitWhen } from '@shared-client/visitFormat';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

type Translate = (key: string, fallback?: string) => string;

/** «Айгуль, мастер»; a client, the system and a deleted account have no name. */
function authorLabel({ actor_role, actor_name }: Pick<BookingHistoryEventDto, 'actor_role' | 'actor_name'>, t: Translate): string {
    const role = t(`booking.history.actor.${bookingActorRole(actor_role)}`);
    return actor_name ? `${actor_name}, ${role}` : role;
}

/** «У стойки» is said on the site only: the app has no word for it and shows the name alone. */
const viaOf = (event: Pick<BookingHistoryEventDto, 'via'>) => event.via === 'desk' ? 'desk' : bookingEventVia(event);

/** One event as two lines: what happened, then who, how and why. */
function eventNote(event: BookingHistoryEventDto, t: Translate): string {
    const who = authorLabel(event, t);
    const via = viaOf(event);
    const reason = bookingEventReason(event);
    const reasonText = reason?.kind === 'text' ? reason.text
        : reason?.kind === 'code' ? t(event.kind === 'cancel_requested' && reason.code === 'master_unavailable' ? 'booking.cancelRequest.askReason' : `booking.cancelReason.${reason.code}`)
        : reason ? t('booking.history.reasonNotStated', 'причина не указана') : null;
    return [who, via ? t(`booking.history.via.${via}`) : null, reasonText,
        event.client_told ? t('booking.history.clientTold', 'клиента предупредили сами') : null,
        event.after_move ? t('booking.history.afterMove', 'после переноса салоном') : null].filter(Boolean).join(' · ');
}

/** «История записи» for the team (docs/BOOKING_CANCELLATION.md): every change of the status, the time or the master. */
export function BookingHistoryBlock({ history, timeZone }: { history: BookingHistoryDto; timeZone: string }) {
    const { t, locale } = useLanguage();
    const when = (iso: string) => formatVisitWhen(iso, null, locale, timeZone);
    // Null for a booking made before the author was written down: only the time is said then.
    const author = history.created_by;
    const authorVia = author ? viaOf(author) : null;
    // A move by the business may change the time and the master at once.
    const changes = (event: BookingHistoryEventDto): string[] => [
        event.kind === 'moved' && event.old_start_at && event.new_start_at ? `${when(event.old_start_at)} → ${when(event.new_start_at)}` : '',
        (event.kind === 'moved' || event.kind === 'staff_changed') && event.new_staff_name ? [event.old_staff_name, event.new_staff_name].filter(Boolean).join(' → ') : '',
    ].filter(Boolean);
    return (
        <section className="space-y-2" aria-labelledby="booking-history-title" data-testid="booking-history">
            <h2 id="booking-history-title" className="kz-type-title text-[var(--text-primary)]">{t('booking.history.title', 'История записи')}</h2>
            <ol className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
                <li className="px-4 py-3">
                    <p className="text-[15px] text-[var(--text-primary)]">{t('booking.history.created', 'Запись создана')}</p>
                    {author ? (
                        <p className="break-words text-sm text-[var(--text-secondary)]" data-testid="booking-history-author">
                            {[authorLabel(author, t), authorVia ? t(`booking.history.via.${authorVia}`) : null].filter(Boolean).join(' · ')}
                        </p>
                    ) : null}
                    <p className="text-sm text-[var(--text-secondary)]">{when(history.created_at)}</p>
                </li>
                {history.events.map((event) => {
                    return (
                        <li key={event.id} className="px-4 py-3" data-testid="booking-history-event">
                            <p className="text-[15px] text-[var(--text-primary)]">{t(event.correction ? `booking.history.corrected.${event.kind}` : `booking.history.kind.${event.kind}`)}</p>
                            {changes(event).map((line) => <p key={line} className="text-sm text-[var(--text-primary)]">{line}</p>)}
                            <p className="break-words text-sm text-[var(--text-secondary)]">{eventNote(event, t)}</p>
                            <p className="text-sm text-[var(--text-secondary)]">{when(event.at)}</p>
                        </li>
                    );
                })}
            </ol>
        </section>
    );
}
