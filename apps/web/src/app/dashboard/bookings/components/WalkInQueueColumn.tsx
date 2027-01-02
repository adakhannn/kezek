'use client';

import {
    bookingsAround, canReturnToQueue, mainQueueAction, queueConflictKind, queueTicketActions, shownDelay,
    type QueueBookingByTime, type QueueConflictView,
} from '@shared-client/queueBoard';
import type { ReactNode } from 'react';

import { callTimedOut, clockTime, minutesSince, serviceName, splitEntries, type QueueAction, type QueueEntry, type QueueStaff } from './walkInQueueModel';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import type { I18nKey } from '@/app/_components/i18n/dictionaries';
import { ClientCardLauncher } from '@/app/dashboard/clients/ClientCardLauncher';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { isDeletedClientName } from '@/lib/clientCard/clientCardTypes';

/** What a command of this master led to; it stays until the next one. */
export type ColumnNotice = { problem?: { variant: 'warning' | 'danger'; text: string }; conflict?: QueueConflictView | null; overHours?: boolean };

/** Who says whether a client with a booking by time came: the desk both ways, a master «Пришёл» or nothing (docs/BUSINESS_SECTIONS.md). */
export type QueueAttendance = 'both' | 'came' | 'none';

type Props = {
    member: QueueStaff;
    timezone: string;
    now: number;
    callTimeoutMin: number;
    /** False while «Финансы» are off: a master without a shift is not a master who forgot to open one. */
    shifts: boolean;
    /** The key of the command that is on its way (useWalkInQueue). */
    busy: string | null;
    disabled: boolean;
    attendance: QueueAttendance;
    canRemove: boolean;
    /** The client card opens from a ticket; an administrator has none. */
    cards: boolean;
    /** The business of the cards outside the business cabinet. */
    bizId?: string;
    /** The master's own block has its own heading. */
    showName?: boolean;
    /** False while the live queue is off: a master takes those who walk in («Принять клиента»), and nobody waits. */
    queueOn?: boolean;
    /** Under the buttons of a visit that goes on. */
    underServing?: (entry: QueueEntry) => ReactNode;
    notice?: ColumnNotice;
    onNoticeClose: () => void;
    onAction: (entry: QueueEntry, action: QueueAction) => void;
    onCallNext: (next: { entryId: string; finishId: string | null }) => void;
    onAttend: (bookingId: string, attended: boolean) => void;
};

/**
 * One master of the live queue (docs/WALK_IN_QUEUE.md §11): who is with the master, the bookings by time around the queue, who waits, and
 * one big button for the next one.
 */
export function WalkInQueueColumn({
    member, timezone, now, callTimeoutMin, shifts, busy, disabled, attendance, canRemove, cards, bizId, showName = true, queueOn = true, underServing, notice, onNoticeClose, onAction, onCallNext, onAttend,
}: Props) {
    const { t, locale } = useLanguage();
    const { current, waiting } = splitEntries(member.entries);
    const main = mainQueueAction(member.entries);
    const delay = shownDelay(member.delay_min);
    const conflict = notice?.conflict ?? null;
    const kind = conflict ? queueConflictKind(conflict, now) : null;
    const around = bookingsAround(member.bookings, now);
    // The booking a visit has just gone over is shown even when the board does not name it.
    const onNow: QueueBookingByTime | null = around.current
        ?? (conflict && kind === 'current' ? { id: conflict.booking_id, start_at: conflict.start_at, end_at: conflict.end_at, status: conflict.status ?? 'confirmed', client_name: conflict.client_name } : null);

    const fill = (key: I18nKey, values: Record<string, string>) => Object.entries(values).reduce((text, [name, value]) => text.replace(`{${name}}`, () => value), t(key));
    const who = (entry: QueueEntry) => isDeletedClientName(entry.client_name) ? t('clients.deleted') : entry.client_name || t('queue.walkInClient');
    const range = (visit: { start_at: string; end_at: string }) => `${clockTime(visit.start_at, timezone)}–${clockTime(visit.end_at, timezone)}`;
    const byTime = (key: I18nKey, booking: { start_at: string; end_at: string; client_name?: string | null }) =>
        fill(key, { client: isDeletedClientName(booking.client_name) ? t('clients.deleted') : booking.client_name || t('queue.byTime.client'), time: range(booking) });
    /** «ждёт 7 мин»: within the first minute there is no number to say. */
    const since = (iso: string | null | undefined, minutes: I18nKey, justNow: I18nKey) => {
        const passed = minutesSince(iso, now);
        return passed > 0 ? fill(minutes, { min: String(passed) }) : t(justNow);
    };
    const caption = 'type-caption text-[var(--text-muted)]';

    const button = (entry: QueueEntry, action: QueueAction, timedOut = false) => (
        <Button
            key={action}
            type="button"
            size="sm"
            variant={action === 'remove' ? 'ghost' : action === 'skip' ? (timedOut ? 'danger' : 'outline') : action === 'start' && entry.status === 'called' ? 'primary' : 'secondary'}
            isLoading={busy === `${entry.id}:${action}`}
            disabled={disabled}
            onClick={() => onAction(entry, action)}
            aria-label={`${t(`queue.action.${action}`)}: ${who(entry)}`}
        >
            {t(`queue.action.${action}`)}
        </Button>
    );

    function ticket(entry: QueueEntry, buttons: ReactNode, badge: ReactNode, timing: string) {
        const phone = entry.client_phone || entry.client_phone_masked;
        const later = entry.later_booking;
        return (
            <li key={entry.id} className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] px-3 py-2" data-testid="walk-in-entry">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                        <p className="type-label text-[var(--text-primary)]">
                            {who(entry)}
                            {phone ? <span className="type-caption ml-2 text-[var(--text-muted)]">{phone}</span> : null}
                        </p>
                        <p className="type-caption text-[var(--text-secondary)]">{entry.services.map((service) => serviceName(service, locale)).join(', ')}</p>
                        {cards && (entry.client_id || entry.client_phone) ? (
                            <ClientCardLauncher
                                className="block"
                                bizId={bizId}
                                clientId={entry.client_id}
                                clientPhone={entry.client_phone}
                                clientName={entry.client_name}
                                booking={entry.booking_id ? { id: entry.booking_id, startAt: entry.start_at } : null}
                            />
                        ) : null}
                        <p className={caption}>{timing}</p>
                        {entry.here_at ? <p className="type-caption text-[var(--status-warning)]" data-testid="walk-in-here">{fill('queue.hereSaid', { time: clockTime(entry.here_at, timezone) })}</p> : null}
                        {entry.status === 'waiting' && entry.fits_today === false ? <p className="type-caption text-[var(--status-warning)]">{t('queue.notToday')}</p> : null}
                        {entry.status === 'called' && entry.gets_messages === false ? (
                            <p className="type-caption text-[var(--status-warning)]" data-testid="walk-in-call-aloud">{t(phone ? 'queue.callAloudOrPhone' : 'queue.callAloud')}</p>
                        ) : null}
                        {later ? (
                            <p className={caption}>{fill(later.staff_name ? 'queue.laterBooking' : 'queue.laterBookingAnyone', { time: clockTime(later.start_at, timezone), staff: later.staff_name ?? '' })}</p>
                        ) : null}
                    </div>
                    {badge}
                </div>
                <div className="mt-2 flex flex-wrap gap-2">{buttons}</div>
            </li>
        );
    }

    function active(entry: QueueEntry) {
        const timedOut = callTimedOut(entry, callTimeoutMin, now);
        const timing = entry.status === 'waiting'
            ? `${fill('queue.eta', { time: clockTime(entry.eta_start ?? entry.start_at, timezone) })} · ${since(entry.joined_at, 'queue.waitedMin', 'queue.waitedNow')}`
            : entry.status === 'called' ? since(entry.called_at, 'queue.calledAgo', 'queue.calledNow')
                : fill('queue.planned', { time: range(entry) });
        const badge = (
            <Badge variant={entry.status === 'serving' ? 'success' : entry.status === 'called' ? (timedOut ? 'warning' : 'accent') : 'neutral'}>
                {timedOut ? t('queue.notArrived') : t(entry.status === 'serving' ? 'queue.status.serving' : entry.status === 'called' ? 'queue.status.called' : 'queue.status.waiting')}
            </Badge>
        );
        const buttons = queueTicketActions(entry.status, canRemove).map((action) => button(entry, action, timedOut));
        return ticket(entry, entry.status === 'serving' && underServing ? <>{buttons}{underServing(entry)}</> : buttons, badge, timing);
    }

    /** The visit by time that is going on. When somebody from the queue takes its time: did its client come? Or they have, and the time stays theirs. */
    function nowByTime(booking: QueueBookingByTime) {
        const open = booking.status === 'confirmed';
        const asked = kind === 'current' && conflict?.booking_id === booking.id && (open || booking.status === 'paid');
        const text = !asked ? 'queue.byTime.now' : !open ? 'queue.conflict.arrived' : attendance === 'both' ? 'queue.conflict.current' : 'queue.conflict.currentAsk';
        return (
            <div
                className={`mt-3 rounded-[var(--radius-md)] border px-3 py-2 ${asked ? 'border-[color:color-mix(in_srgb,var(--status-warning)_40%,transparent)] bg-[var(--status-warning-soft)]' : 'border-[var(--border-subtle)] bg-[var(--surface-raised)]'}`}
                role={asked ? 'alert' : undefined}
                data-testid="walk-in-by-time"
            >
                <p className="type-body text-[var(--text-primary)]">{byTime(text, booking)}</p>
                {open && attendance !== 'none' ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                        <Button type="button" size="sm" variant="secondary" isLoading={busy === `${booking.id}:came`} disabled={disabled} onClick={() => onAttend(booking.id, true)}>
                            {t('queue.byTime.came')}
                        </Button>
                        {attendance === 'both' ? (
                            <Button type="button" size="sm" variant="outline" isLoading={busy === `${booking.id}:absent`} disabled={disabled} onClick={() => onAttend(booking.id, false)}>
                                {t('queue.byTime.absent')}
                            </Button>
                        ) : null}
                    </div>
                ) : null}
            </div>
        );
    }

    const shift = member.shift === 'open' ? t('queue.shift.open') : member.shift === 'closed' ? t('queue.shift.closed') : t('queue.shift.none');
    const facts = [
        ...(!member.working_today ? [t('queue.notWorkingToday')] : shifts ? [shift] : []),
        ...(queueOn || waiting.length > 0 ? [fill('queue.waitingCount', { count: String(waiting.length) })] : []),
        ...(delay ? [fill('queue.delay', { min: String(delay) })] : []),
    ];
    const recent = member.recent.filter((entry) => canReturnToQueue(entry, now));

    return (
        <Card variant="elevated" padding="md" data-testid="walk-in-staff">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                    {showName ? <h3 className="type-section-title text-[var(--text-primary)]">{member.name}</h3> : null}
                    <p className={caption}>{facts.join(' · ')}</p>
                    {main ? <p className="type-caption text-[var(--text-secondary)]">{fill('queue.next', { name: who(main.next) })}</p> : null}
                </div>
                {main ? (
                    <Button
                        type="button"
                        disabled={disabled}
                        isLoading={busy === `${member.staff_id}:next`}
                        onClick={() => onCallNext({ entryId: main.next.id, finishId: main.finishId })}
                        data-testid="walk-in-call-next"
                    >
                        {t(main.finishId ? 'queue.action.finishNext' : 'queue.action.callNext')}
                    </Button>
                ) : null}
            </div>
            <div aria-live="polite" className="empty:hidden mt-3 space-y-2">
                {notice?.problem ? <AlertBanner compact variant={notice.problem.variant} message={notice.problem.text} onClose={onNoticeClose} closeLabel={t('common.close')} /> : null}
                {conflict && kind !== 'current' ? (
                    <AlertBanner
                        compact
                        variant="warning"
                        message={kind === 'queue' ? byTime('queue.conflictQueue', conflict) : byTime('queue.conflict.upcoming', conflict)}
                        onClose={onNoticeClose}
                        closeLabel={t('common.close')}
                    />
                ) : null}
                {notice?.overHours ? <AlertBanner compact variant="warning" message={t('queue.overHours')} onClose={onNoticeClose} closeLabel={t('common.close')} /> : null}
            </div>
            {onNow ? nowByTime(onNow) : null}
            {current.length > 0 ? (
                <section className="mt-3">
                    <h4 className="type-label text-[var(--text-secondary)]">{t('queue.now')}</h4>
                    <ul className="mt-1 space-y-2">{current.map(active)}</ul>
                </section>
            ) : null}
            {around.next ? <p className="type-caption mt-3 text-[var(--text-secondary)]" data-testid="walk-in-by-time-next">{byTime('queue.byTime.next', around.next)}</p> : null}
            {queueOn || waiting.length > 0 ? (
                <section className="mt-3">
                    <h4 className="type-label text-[var(--text-secondary)]">{t('queue.waiting')}</h4>
                    {waiting.length === 0 ? <p className={`${caption} mt-1`}>{t('queue.empty')}</p> : <ol className="mt-1 space-y-2">{waiting.map(active)}</ol>}
                </section>
            ) : null}
            {recent.length > 0 ? (
                <section className="mt-3">
                    <h4 className="type-label text-[var(--text-secondary)]">{t('queue.recent')}</h4>
                    <ul className="mt-1 space-y-2">
                        {recent.map((entry) => ticket(entry, button(entry, 'return'), null, fill('queue.returnUntil', { time: clockTime(entry.return_until, timezone) })))}
                    </ul>
                </section>
            ) : null}
        </Card>
    );
}
