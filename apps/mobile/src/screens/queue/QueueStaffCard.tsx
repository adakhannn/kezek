import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import ClientContactActions from '../../components/ClientContactActions';
import { StatusPill } from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import { colors } from '../../constants/colors';
import { radii, space, tabular, type Tone, typeScale } from '../../constants/theme';
import { translatePlural, useLanguage, type MobileI18nKey } from '../../i18n';
import { formatTime } from '../../utils/format';
import { getServiceName } from '../../utils/i18n';
import { clientKeyOf } from '../manage/clients/clientsData';
import { callTimedOut, minutesBetween, type QueueAction, type QueueEntry, type QueueStaff } from './queueApi';
import { useEntryName } from './useQueueActions';

const STATUS: Record<string, { key: MobileI18nKey; tone: Tone }> = {
    waiting: { key: 'queue.status.waiting', tone: 'neutral' },
    called: { key: 'queue.status.called', tone: 'warning' },
    serving: { key: 'queue.status.serving', tone: 'success' },
};

/** The buttons of a ticket by its state (walk_in_command transitions); the master has no «Убрать». */
export function entryActions(status: string, canRemove: boolean): QueueAction[] {
    const actions: QueueAction[] = status === 'waiting' ? ['call', 'start', 'skip']
        : status === 'called' ? ['start', 'done', 'skip']
            : status === 'serving' ? ['done'] : [];
    return canRemove && actions.length > 0 ? [...actions, 'remove'] : actions;
}

/** The shift line of a master: today's staff_shifts status, or no working time. */
export function shiftLabel(member: Pick<QueueStaff, 'working_today' | 'shift'>): { key: MobileI18nKey; tone: Tone } {
    if (member.shift === 'open') return { key: 'queue.shift.open', tone: 'success' };
    if (member.shift === 'closed') return { key: 'queue.shift.closed', tone: 'neutral' };
    if (!member.working_today) return { key: 'queue.shift.notWorking', tone: 'neutral' };
    return { key: 'queue.shift.notOpen', tone: 'warning' };
}

type Props = {
    member: QueueStaff;
    timezone?: string | null;
    callTimeoutMin: number;
    now: Date;
    /** The reception names each master; the master's own block does not. */
    showName: boolean;
    canRemove: boolean;
    pending: string | null;
    conflict?: string;
    onAction: (entry: QueueEntry, action: QueueAction) => void;
    onCallNext: (staffId: string) => void;
    onSkipAndNext: (entry: QueueEntry, hasNext: boolean) => void;
    /**
     * Ticket → client card (client card step 3): the reception for any ticket, the master only for their own
     * booking (the server answers 403 otherwise). Absent: no button.
     */
    onOpenCard?: (entry: QueueEntry, key: string) => void;
};

/**
 * One master's queue: the current client (called or in service), the waiting line in its order, «Позвать
 * следующего», and the ticket buttons. After «Позвать» a timer runs; when call_timeout_min passed the salon
 * sees «Не подошёл?» (§4.6). Statuses are words and colours, never colour alone.
 */
export default function QueueStaffCard({
    member, timezone, callTimeoutMin, now, showName, canRemove, pending, conflict, onAction, onCallNext, onSkipAndNext, onOpenCard,
}: Props) {
    const { t } = useLanguage();
    const shift = shiftLabel(member);
    const current = member.entries.filter((entry) => entry.status !== 'waiting');
    const waiting = member.entries.filter((entry) => entry.status === 'waiting');
    const busy = pending !== null;
    // «Подождать ещё» restarts the timer on this phone only (the server keeps no such state).
    const [snoozed, setSnoozed] = useState<Record<string, number>>({});

    const renderEntry = (entry: QueueEntry) => (
        <QueueEntryRow
            key={entry.id}
            entry={entry}
            timezone={timezone}
            now={now}
            canRemove={canRemove}
            pending={pending}
            busy={busy}
            timedOut={callTimedOut(entry, callTimeoutMin, now, snoozed[entry.id])}
            onAction={onAction}
            onSkipAndNext={() => onSkipAndNext(entry, waiting.length > 0)}
            onWaitMore={() => setSnoozed((value) => ({ ...value, [entry.id]: now.getTime() }))}
            onOpenCard={onOpenCard}
        />
    );

    return (
        <Card variant="plain" padding="md" style={styles.card} testID={`queue-staff-${member.staff_id}`}>
            <View style={styles.header}>
                <View style={styles.headerText}>
                    {showName ? <Text style={styles.name} accessibilityRole="header">{member.name}</Text> : null}
                    <Text style={styles.meta} accessibilityLiveRegion="polite">
                        {waiting.length > 0 ? translatePlural(t, 'queue.peopleWaiting', waiting.length) : t('queue.staffEmpty')}
                    </Text>
                </View>
                <StatusPill label={t(shift.key)} tone={shift.tone} testID={`queue-shift-${member.staff_id}`} />
            </View>

            {conflict ? <FeedbackBanner variant="warning" message={conflict} compact /> : null}

            {current.length > 0 ? (
                <View style={styles.group}>
                    <Text style={styles.overline}>{t('queue.current')}</Text>
                    {current.map(renderEntry)}
                </View>
            ) : null}

            {waiting.length > 0 ? (
                <View style={styles.group}>
                    <Text style={styles.overline}>{t('queue.waitingList')}</Text>
                    {waiting.map(renderEntry)}
                </View>
            ) : null}

            {waiting.length > 0 ? (
                <Button
                    title={t('queue.callNext')}
                    onPress={() => onCallNext(member.staff_id)}
                    loading={pending === `next:${member.staff_id}`}
                    disabled={busy}
                    fullWidth
                    accessibilityLabel={showName ? t('queue.action.a11y', { action: t('queue.callNext'), name: member.name }) : undefined}
                    testID={`queue-call-next-${member.staff_id}`}
                />
            ) : null}
        </Card>
    );
}

const ACTION_KEYS: Record<QueueAction, MobileI18nKey> = {
    call: 'queue.action.call',
    start: 'queue.action.start',
    done: 'queue.action.done',
    skip: 'queue.action.skip',
    remove: 'queue.action.remove',
};

function QueueEntryRow({
    entry, timezone, now, canRemove, pending, busy, timedOut, onAction, onSkipAndNext, onWaitMore, onOpenCard,
}: {
    entry: QueueEntry;
    timezone?: string | null;
    now: Date;
    canRemove: boolean;
    pending: string | null;
    busy: boolean;
    timedOut: boolean;
    onAction: (entry: QueueEntry, action: QueueAction) => void;
    onSkipAndNext: () => void;
    onWaitMore: () => void;
    onOpenCard?: (entry: QueueEntry, key: string) => void;
}) {
    const { t, locale } = useLanguage();
    const nameOf = useEntryName();
    const name = nameOf(entry);
    const status = STATUS[entry.status] ?? STATUS.waiting;
    const services = entry.services.map((service) => getServiceName(service, locale)).filter(Boolean).join(', ');
    const waited = minutesBetween(entry.joined_at, now);
    const called = minutesBetween(entry.called_at, now);
    // A walk-in without an account or a phone has no card.
    const cardKey = onOpenCard ? clientKeyOf({ client_id: entry.client_id ?? null, client_phone: entry.client_phone ?? null }) : null;

    const line = entry.status === 'waiting'
        ? `${t('queue.entry.planned', { time: formatTime(entry.eta_start ?? entry.start_at, timezone) })} · ${waited > 0 ? t('queue.entry.waited', { minutes: String(waited) }) : t('queue.entry.waitedJustNow')}`
        : entry.status === 'called'
            ? (called > 0 ? t('queue.entry.calledAgo', { minutes: String(called) }) : t('queue.entry.calledNow'))
            : t('queue.entry.visit', { range: `${formatTime(entry.start_at, timezone)}–${formatTime(entry.end_at, timezone)}` });

    return (
        <View style={styles.entry} testID={`queue-entry-${entry.id}`}>
            <View style={styles.entryTop}>
                <View style={styles.timeBox}>
                    <Text style={styles.timeText}>{formatTime(entry.status === 'waiting' ? entry.eta_start ?? entry.start_at : entry.start_at, timezone)}</Text>
                </View>
                <View style={styles.entryBody}>
                    <Text style={styles.entryName} numberOfLines={1}>{name}</Text>
                    {services ? <Text style={styles.meta} numberOfLines={2}>{services}</Text> : null}
                    <Text style={styles.meta} accessibilityLiveRegion="polite">{line}</Text>
                </View>
                <StatusPill label={t(status.key)} tone={status.tone} />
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
                                <Button title={t('queue.noShow.next')} onPress={onSkipAndNext} size="sm" variant="danger" disabled={busy} fullWidth testID={`queue-noshow-next-${entry.id}`} />
                            </View>
                            <View style={styles.action}>
                                <Button title={t('queue.noShow.wait')} onPress={onWaitMore} size="sm" variant="outline" disabled={busy} fullWidth testID={`queue-wait-more-${entry.id}`} />
                            </View>
                        </View>
                    )}
                />
            ) : null}

            <View style={styles.actions}>
                {entryActions(entry.status, canRemove).map((action) => (
                    <View key={action} style={styles.action}>
                        <Button
                            title={t(ACTION_KEYS[action])}
                            onPress={() => onAction(entry, action)}
                            size="sm"
                            variant={action === 'remove' || action === 'skip' ? 'ghost' : 'outline'}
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
    overline: { ...typeScale.overline, color: colors.text.secondary },
    group: { gap: space.sm },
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
