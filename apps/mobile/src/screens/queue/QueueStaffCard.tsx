import { useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
    bookingsAround, canReturnToQueue, mainQueueAction, nextInQueue, queueConflictKind, queueTicketActions, shownDelay, type QueueBookingByTime,
} from '@shared-client/queueBoard';

import ClientContactActions from '../../components/ClientContactActions';
import { StatusPill } from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import { colors } from '../../constants/colors';
import { radii, space, tabular, type Tone, typeScale } from '../../constants/theme';
import { translatePlural, useLanguage, type MobileI18nKey } from '../../i18n';
import { localizedClientName } from '../../utils/clientName';
import { formatTime } from '../../utils/format';
import { getServiceName } from '../../utils/i18n';
import { clientKeyOf } from '../manage/clients/clientsData';
import { callTimedOut, minutesBetween, type QueueAction, type QueueEntry, type QueueStaff } from './queueApi';
import { useEntryName, type QueueNotice } from './useQueueActions';

const STATUS: Record<string, { key: MobileI18nKey; tone: Tone }> = {
    waiting: { key: 'queue.status.waiting', tone: 'neutral' },
    called: { key: 'queue.status.called', tone: 'warning' },
    serving: { key: 'queue.status.serving', tone: 'success' },
};

/** Who says whether a client with a booking by time came: the salon both ways, a master «Пришёл» or nothing (docs/BUSINESS_SECTIONS.md). */
export type QueueAttendance = 'both' | 'came' | 'none';

/** The shift line of a master: today's staff_shifts status, or no working time. Null while «Финансы» are off: nobody opens a shift then. */
export function shiftLabel(member: Pick<QueueStaff, 'working_today' | 'shift'>, shifts = true): { key: MobileI18nKey; tone: Tone } | null {
    if (shifts && member.shift === 'open') return { key: 'queue.shift.open', tone: 'success' };
    if (shifts && member.shift === 'closed') return { key: 'queue.shift.closed', tone: 'neutral' };
    if (!member.working_today) return { key: 'queue.shift.notWorking', tone: 'neutral' };
    return shifts ? { key: 'queue.shift.notOpen', tone: 'warning' } : null;
}

type Props = {
    member: QueueStaff;
    timezone?: string | null;
    callTimeoutMin: number;
    now: Date;
    /** False while «Финансы» are off: a master without a shift is not a master who forgot to open one. */
    shifts: boolean;
    /** The reception names each master; the master's own block does not. */
    showName: boolean;
    canRemove: boolean;
    attendance: QueueAttendance;
    pending: string | null;
    notice?: QueueNotice;
    onNoticeClose: () => void;
    onAction: (entry: QueueEntry, action: QueueAction) => void;
    onCallNext: (next: { entryId: string; finishId: string | null }) => void;
    /** «Не подошёл — следующий»: the no-show, then the one who waits first. */
    onSkipAndNext: (entry: QueueEntry, next: QueueEntry | null) => void;
    onAttend: (booking: QueueBookingByTime, attended: boolean) => void;
    /**
     * Ticket → client card (client card step 3): the reception for any ticket, the master only for their own
     * booking (the server answers 403 otherwise). Absent: no button.
     */
    onOpenCard?: (entry: QueueEntry, key: string) => void;
};

/**
 * One master's queue (docs/WALK_IN_QUEUE.md §11), as on the website: who is with the master, the bookings by time around the queue, one
 * big button for the next one, the waiting line, and who did not come and can still be put back. After «Позвать» a timer runs; when
 * call_timeout_min passed the salon sees «Не подошёл?» (§4.6). Statuses are words and colours, never colour alone.
 */
export default function QueueStaffCard({
    member, timezone, callTimeoutMin, now, shifts, showName, canRemove, attendance, pending, notice, onNoticeClose, onAction, onCallNext, onSkipAndNext, onAttend, onOpenCard,
}: Props) {
    const { t } = useLanguage();
    const nameOf = useEntryName();
    const at = now.getTime();
    const shift = shiftLabel(member, shifts);
    const current = member.entries.filter((entry) => entry.status !== 'waiting');
    const waiting = member.entries.filter((entry) => entry.status === 'waiting');
    const recent = member.recent.filter((entry) => canReturnToQueue(entry, at));
    const main = mainQueueAction(member.entries);
    const delay = shownDelay(member.delay_min);
    const busy = pending !== null;
    // «Подождать ещё» restarts the timer on this phone only (the server keeps no such state).
    const [snoozed, setSnoozed] = useState<Record<string, number>>({});

    const conflict = notice?.conflict ?? null;
    const kind = conflict ? queueConflictKind(conflict, at) : null;
    const around = bookingsAround(member.bookings, at);
    // The booking a visit has just gone over is shown even when the board does not name it.
    const onNow: QueueBookingByTime | null = around.current
        ?? (conflict && kind === 'current' ? { id: conflict.booking_id, start_at: conflict.start_at, end_at: conflict.end_at, status: conflict.status ?? 'confirmed', client_name: conflict.client_name } : null);
    const byTime = (key: MobileI18nKey, booking: { start_at: string; end_at: string; client_name?: string | null }) => t(key, {
        client: localizedClientName(booking.client_name, t) ?? t('queue.byTime.client'),
        time: `${formatTime(booking.start_at, timezone)}–${formatTime(booking.end_at, timezone)}`,
    });

    const renderEntry = (entry: QueueEntry) => (
        <QueueEntryRow
            key={entry.id}
            entry={entry}
            timezone={timezone}
            now={now}
            actions={entry.status === 'skipped' ? ['return'] : queueTicketActions(entry.status, canRemove)}
            pending={pending}
            busy={busy}
            timedOut={callTimedOut(entry, callTimeoutMin, now, snoozed[entry.id])}
            hasNext={waiting.length > 0}
            onAction={onAction}
            onSkipAndNext={() => onSkipAndNext(entry, nextInQueue(member.entries))}
            onWaitMore={() => setSnoozed((value) => ({ ...value, [entry.id]: at }))}
            onOpenCard={onOpenCard}
        />
    );

    return (
        <Card variant="plain" padding="md" style={styles.card} testID={`queue-staff-${member.staff_id}`}>
            <View style={styles.header}>
                <View style={styles.headerText}>
                    {showName ? <Text style={styles.name} accessibilityRole="header">{member.name}</Text> : null}
                    <Text style={styles.meta} accessibilityLiveRegion="polite">
                        {[
                            waiting.length > 0 ? translatePlural(t, 'queue.peopleWaiting', waiting.length) : t('queue.staffEmpty'),
                            ...(delay ? [t('queue.delay', { min: String(delay) })] : []),
                        ].join(' · ')}
                    </Text>
                </View>
                {shift ? <StatusPill label={t(shift.key)} tone={shift.tone} testID={`queue-shift-${member.staff_id}`} /> : null}
            </View>

            {conflict && kind !== 'current' ? (
                <FeedbackBanner variant="warning" message={byTime(kind === 'queue' ? 'queue.conflictQueue' : 'queue.conflict.upcoming', conflict)} compact onClose={onNoticeClose} />
            ) : null}
            {notice?.overHours ? <FeedbackBanner variant="warning" message={t('queue.overHours')} compact onClose={onNoticeClose} /> : null}

            {onNow ? (
                <BookingNow
                    booking={onNow}
                    // Somebody from the queue takes the time of this booking: did its client come? Or they have, and the time stays theirs.
                    asked={kind === 'current' && conflict?.booking_id === onNow.id}
                    attendance={attendance}
                    pending={pending}
                    busy={busy}
                    text={byTime}
                    onAttend={onAttend}
                />
            ) : null}

            {current.length > 0 ? <Group title={t('queue.current')}>{current.map(renderEntry)}</Group> : null}

            {around.next ? <Text style={styles.meta} testID={`queue-by-time-next-${member.staff_id}`}>{byTime('queue.byTime.next', around.next)}</Text> : null}

            {main ? (
                <View style={styles.main}>
                    <Button
                        title={t(main.finishId ? 'queue.action.finishNext' : 'queue.callNext')}
                        onPress={() => onCallNext({ entryId: main.next.id, finishId: main.finishId })}
                        loading={pending === `next:${member.staff_id}`}
                        disabled={busy}
                        fullWidth
                        accessibilityLabel={showName
                            ? t('queue.action.a11y', { action: t(main.finishId ? 'queue.action.finishNext' : 'queue.callNext'), name: member.name })
                            : undefined}
                        testID={`queue-call-next-${member.staff_id}`}
                    />
                    <Text style={[styles.meta, styles.centered]}>{t('queue.next', { name: nameOf(main.next) })}</Text>
                </View>
            ) : null}

            {waiting.length > 0 ? <Group title={t('queue.waitingList')}>{waiting.map(renderEntry)}</Group> : null}
            {recent.length > 0 ? <Group title={t('queue.recent')}>{recent.map(renderEntry)}</Group> : null}
        </Card>
    );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
    return (
        <View style={styles.group}>
            <Text style={styles.overline}>{title}</Text>
            {children}
        </View>
    );
}

/** The visit by time that is going on, with «Пришёл» / «Не пришёл» for whoever may say it. */
function BookingNow({ booking, asked, attendance, pending, busy, text, onAttend }: {
    booking: QueueBookingByTime;
    asked: boolean;
    attendance: QueueAttendance;
    pending: string | null;
    busy: boolean;
    text: (key: MobileI18nKey, booking: QueueBookingByTime) => string;
    onAttend: (booking: QueueBookingByTime, attended: boolean) => void;
}) {
    const { t } = useLanguage();
    const open = booking.status === 'confirmed';
    const buttons = open && attendance !== 'none' ? (
        <View style={styles.actions}>
            <View style={styles.action}>
                <Button title={t('queue.byTime.came')} onPress={() => onAttend(booking, true)} size="sm" variant="outline" loading={pending === `${booking.id}:came`} disabled={busy} fullWidth testID={`queue-came-${booking.id}`} />
            </View>
            {attendance === 'both' ? (
                <View style={styles.action}>
                    <Button title={t('queue.byTime.absent')} onPress={() => onAttend(booking, false)} size="sm" variant="outline" loading={pending === `${booking.id}:absent`} disabled={busy} fullWidth testID={`queue-absent-${booking.id}`} />
                </View>
            ) : null}
        </View>
    ) : null;
    return asked && (open || booking.status === 'paid') ? (
        <FeedbackBanner
            variant="warning"
            message={text(!open ? 'queue.conflict.arrived' : attendance === 'both' ? 'queue.conflict.current' : 'queue.conflict.currentAsk', booking)}
            compact
            action={buttons}
        />
    ) : (
        <View style={styles.now} testID={`queue-by-time-${booking.id}`}>
            <Text style={styles.nowText}>{text('queue.byTime.now', booking)}</Text>
            {buttons}
        </View>
    );
}

const ACTION_KEYS: Record<QueueAction, MobileI18nKey> = {
    call: 'queue.action.call',
    start: 'queue.action.start',
    done: 'queue.action.done',
    skip: 'queue.action.skip',
    remove: 'queue.action.remove',
    return: 'queue.action.return',
};

function QueueEntryRow({
    entry, timezone, now, actions, pending, busy, timedOut, hasNext, onAction, onSkipAndNext, onWaitMore, onOpenCard,
}: {
    entry: QueueEntry;
    timezone?: string | null;
    now: Date;
    actions: QueueAction[];
    pending: string | null;
    busy: boolean;
    timedOut: boolean;
    hasNext: boolean;
    onAction: (entry: QueueEntry, action: QueueAction) => void;
    onSkipAndNext: () => void;
    onWaitMore: () => void;
    onOpenCard?: (entry: QueueEntry, key: string) => void;
}) {
    const { t, locale } = useLanguage();
    const nameOf = useEntryName();
    const name = nameOf(entry);
    const skipped = entry.status === 'skipped';
    const status = skipped ? null : STATUS[entry.status] ?? STATUS.waiting;
    const services = entry.services.map((service) => getServiceName(service, locale)).filter(Boolean).join(', ');
    const waited = minutesBetween(entry.joined_at, now);
    const called = minutesBetween(entry.called_at, now);
    const later = entry.later_booking;
    // A walk-in without an account or a phone has no card.
    const cardKey = onOpenCard ? clientKeyOf({ client_id: entry.client_id ?? null, client_phone: entry.client_phone ?? null }) : null;

    const line = skipped
        ? (entry.return_until ? t('queue.returnUntil', { time: formatTime(entry.return_until, timezone) }) : '')
        : entry.status === 'waiting'
            ? `${t('queue.entry.planned', { time: formatTime(entry.eta_start ?? entry.start_at, timezone) })} · ${waited > 0 ? t('queue.entry.waited', { minutes: String(waited) }) : t('queue.entry.waitedJustNow')}`
            : entry.status === 'called'
                ? (called > 0 ? t('queue.entry.calledAgo', { minutes: String(called) }) : t('queue.entry.calledNow'))
                : t('queue.entry.visit', { range: `${formatTime(entry.start_at, timezone)}–${formatTime(entry.end_at, timezone)}` });

    return (
        <View style={styles.entry} testID={`queue-entry-${entry.id}`}>
            <View style={styles.entryTop}>
                {skipped ? null : (
                    <View style={styles.timeBox}>
                        <Text style={styles.timeText}>{formatTime(entry.status === 'waiting' ? entry.eta_start ?? entry.start_at : entry.start_at, timezone)}</Text>
                    </View>
                )}
                <View style={styles.entryBody}>
                    <Text style={styles.entryName} numberOfLines={1}>{name}</Text>
                    {services ? <Text style={styles.meta} numberOfLines={2}>{services}</Text> : null}
                    <Text style={styles.meta} accessibilityLiveRegion="polite">{line}</Text>
                    {skipped && entry.here_at ? (
                        <Text style={[styles.meta, styles.warning]} testID={`queue-here-${entry.id}`}>{t('queue.hereSaid', { time: formatTime(entry.here_at, timezone) })}</Text>
                    ) : null}
                    {entry.status === 'waiting' && entry.fits_today === false ? <Text style={[styles.meta, styles.warning]}>{t('queue.notToday')}</Text> : null}
                    {entry.status === 'called' && entry.gets_messages === false ? (
                        <Text style={[styles.meta, styles.warning]} testID={`queue-call-aloud-${entry.id}`}>
                            {t(entry.client_phone ? 'queue.entry.callAloudOrPhone' : 'queue.entry.callAloud')}
                        </Text>
                    ) : null}
                    {later ? (
                        <Text style={styles.meta}>
                            {later.staff_name
                                ? t('queue.laterBooking', { time: formatTime(later.start_at, timezone), staff: later.staff_name })
                                : t('queue.laterBookingAnyone', { time: formatTime(later.start_at, timezone) })}
                        </Text>
                    ) : null}
                </View>
                {status ? <StatusPill label={t(status.key)} tone={status.tone} /> : null}
            </View>

            {entry.client_phone ? <ClientContactActions phone={entry.client_phone} /> : null}
            {cardKey && onOpenCard ? (
                <Button
                    title={t('clientCard.open')}
                    onPress={() => onOpenCard(entry, cardKey)}
                    size="sm"
                    variant="ghost"
                    leadingIcon={<Ionicons name="person-circle-outline" size={18} color={colors.text.primary} />}
                    accessibilityLabel={t('clientCard.open.a11y', { client: name })}
                    testID={`queue-card-${entry.id}`}
                />
            ) : null}

            {timedOut ? (
                <FeedbackBanner
                    variant="warning"
                    title={t('queue.noShow.title')}
                    message={t('queue.noShow.message', { minutes: String(called) })}
                    compact
                    action={(
                        <View style={styles.actions}>
                            <View style={styles.action}>
                                <Button title={t(hasNext ? 'queue.noShow.next' : 'queue.action.skip')} onPress={onSkipAndNext} size="sm" variant="danger" disabled={busy} fullWidth testID={`queue-noshow-next-${entry.id}`} />
                            </View>
                            <View style={styles.action}>
                                <Button title={t('queue.noShow.wait')} onPress={onWaitMore} size="sm" variant="outline" disabled={busy} fullWidth testID={`queue-wait-more-${entry.id}`} />
                            </View>
                        </View>
                    )}
                />
            ) : null}

            <View style={styles.actions}>
                {actions.map((action) => (
                    <View key={action} style={styles.action}>
                        <Button
                            title={t(ACTION_KEYS[action])}
                            onPress={() => onAction(entry, action)}
                            size="sm"
                            // Whoever was called is on the way: the next step is «Начать», and the card has no big button then.
                            variant={action === 'remove' || action === 'skip' ? 'ghost' : action === 'start' && entry.status === 'called' ? 'primary' : 'outline'}
                            loading={pending === entry.id}
                            disabled={busy}
                            fullWidth
                            accessibilityLabel={t('queue.action.a11y', { action: t(ACTION_KEYS[action]), name })}
                            testID={`queue-${action}-${entry.id}`}
                        />
                    </View>
                ))}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    card: { gap: space.md },
    header: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    headerText: { flex: 1, gap: space.xxs },
    name: { ...typeScale.headline, color: colors.text.primary },
    meta: { ...typeScale.caption, color: colors.text.secondary },
    warning: { color: colors.tone.warning.fg },
    centered: { textAlign: 'center' },
    overline: { ...typeScale.overline, color: colors.text.secondary },
    group: { gap: space.sm },
    main: { gap: space.xs },
    now: { gap: space.sm, padding: space.md, borderRadius: radii.chip, backgroundColor: colors.surface.elevated },
    nowText: { ...typeScale.body, color: colors.text.primary },
    entry: { gap: space.sm, paddingVertical: space.sm },
    entryTop: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
    timeBox: {
        minWidth: 56,
        paddingVertical: space.sm,
        paddingHorizontal: space.xs,
        borderRadius: radii.chip,
        backgroundColor: colors.surface.elevated,
        alignItems: 'center',
    },
    timeText: { ...typeScale.bodyStrong, ...tabular, color: colors.text.primary },
    entryBody: { flex: 1, minWidth: 0, gap: space.xxs },
    entryName: { ...typeScale.bodyStrong, color: colors.text.primary },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    action: { flexGrow: 1, flexBasis: '30%' },
});
