import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { QueueToldBy } from '@shared-client/queueBoard';
import { goesInNow } from '@shared-client/takeClient';
import { useQuery } from '@tanstack/react-query';

import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import { KeyValueRow, ListGroup } from '../../components/ui/ListRow';
import Screen from '../../components/ui/Screen';
import { SkeletonCard, SkeletonList } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useToast } from '../../contexts/ToastContext';
import { useAuth } from '../../hooks/useAuth';
import { useEnablePush } from '../../hooks/useEnablePush';
import { useScreenFocused } from '../../hooks/useScreenFocused';
import { useLanguage } from '../../i18n';
import { subscribeToQueuePushes } from '../../lib/pushNotifications';
import type { RootStackParamList } from '../../navigation/types';
import { shortAddress } from '../../utils/address';
import { formatStaffName, getServiceName } from '../../utils/i18n';
import {
    bookedAheadText,
    closedText,
    delayText,
    fetchMyQueue,
    isActiveEntry,
    leaveQueue,
    myQueueKey,
    pickEntry,
    sayHere,
    ticketEta,
    ticketHeadline,
    ticketTime,
    type ClientQueueEntry,
} from './clientQueueApi';
import { QUEUE_POLL_MS, queueErrorMessage } from './queueApi';

type Navigation = NativeStackNavigationProp<RootStackParamList>;

/**
 * The client's tickets (GET /api/queue/my), polled every 15 s while the screen is in front and the app active.
 * `onlyWhileActive`: the home and the cabinet poll only while a ticket is active (most clients have none).
 */
export function useMyQueue({ onlyWhileActive = false }: { onlyWhileActive?: boolean } = {}) {
    const { user } = useAuth();
    const focused = useScreenFocused();
    return useQuery({
        queryKey: myQueueKey(user?.id),
        queryFn: fetchMyQueue,
        enabled: !!user?.id,
        refetchInterval: (current) => {
            if (!focused) return false;
            if (onlyWhileActive && !(current.state.data ?? []).some(isActiveEntry)) return false;
            return QUEUE_POLL_MS;
        },
        refetchIntervalInBackground: false,
        retry: false,
    });
}

/**
 * «Моя очередь» (docs/WALK_IN_QUEUE.md §11): the place in big letters («Вы следующий», «Перед вами 2 человека»),
 * the expected time in the salon's zone, the bookings by time that come before, how late the master is, that today
 * may not be enough, how the client will hear that it is their turn (with nothing to reach them: «Включить уведомления»),
 * the master, the branch with its address and the services; «Мастер готов — подходите» on the success tint;
 * «Выйти из очереди» after a confirmation. A ticket closed in the last hour says why; against «не подошёл» and a
 * removal the client can answer «Я у мастера». Opened from the join, the tablet in the salon, a client queue push
 * (kezek://my-queue/<entryId>) and «Мои записи».
 */
export default function MyQueueScreen() {
    const { params } = useRoute<RouteProp<RootStackParamList, 'MyQueue'>>();
    const navigation = useNavigation<Navigation>();
    const { t } = useLanguage();
    const query = useMyQueue();
    const { refetch } = query;

    useEffect(() => subscribeToQueuePushes(() => { void refetch(); }), [refetch]);

    if (query.isLoading) {
        return (
            <Screen testID="my-queue-loading">
                <SkeletonCard lines={3} />
                <SkeletonList rows={3} avatar={false} />
            </Screen>
        );
    }
    if (query.isError && !query.data) {
        return (
            <Screen>
                <ErrorState title={t('queue.client.ticket.loadError')} onRetry={() => void refetch()} testID="my-queue-error" />
            </Screen>
        );
    }
    const entry = pickEntry(query.data, params?.entryId);
    if (!entry) {
        return (
            <Screen testID="my-queue-empty">
                <EmptyState
                    icon="people-outline"
                    title={t('queue.client.ticket.emptyTitle')}
                    message={t('queue.client.ticket.emptyMessage')}
                    action={<Button title={t('queue.client.ticket.findSalon')} onPress={() => navigation.popTo('Main', { screen: 'Home' })} variant="outline" fullWidth />}
                />
            </Screen>
        );
    }

    return (
        <Screen testID="my-queue" refreshing={query.isRefetching} onRefresh={() => void refetch()}>
            {query.isError ? (
                <FeedbackBanner
                    variant="warning"
                    message={t('queue.refreshError')}
                    compact
                    action={<Button title={t('cabinet.ui.retry')} onPress={() => void refetch()} size="sm" variant="outline" />}
                />
            ) : null}
            <QueueTicket entry={entry} onChanged={() => refetch()} />
        </Screen>
    );
}

export function QueueTicket({ entry, onChanged }: { entry: ClientQueueEntry; onChanged: () => unknown }) {
    const navigation = useNavigation<Navigation>();
    const { t, locale } = useLanguage();
    const { confirm } = useConfirm();
    const { showToast } = useToast();
    const [sending, setSending] = useState<'leave' | 'here' | null>(null);
    const active = isActiveEntry(entry);
    const called = entry.status === 'called';
    const waiting = entry.status === 'waiting';
    const startedAt = entry.status === 'serving' ? ticketTime(entry) : null;
    const time = startedAt ? t('queue.entry.servingSince', { time: startedAt }) : ticketEta(entry, t);
    const facts = waiting ? [bookedAheadText(entry, t), delayText(entry, t)].filter((text): text is string => text !== null) : [];
    const services = entry.services.map((service) => getServiceName(service, locale)).filter(Boolean).join(', ');
    const canLeave = waiting || called;

    const leave = async () => {
        const ok = await confirm({
            title: t('queue.client.leave.title'),
            message: t('queue.client.leave.message'),
            confirmLabel: t('queue.client.leave.confirm'),
            cancelLabel: t('queue.cancel'),
            variant: 'danger',
        });
        if (!ok) return;
        setSending('leave');
        try {
            await leaveQueue(entry.id);
            showToast(t('queue.client.leave.done'), 'success');
        } catch (error) {
            showToast(queueErrorMessage(error, t('queue.client.leave.error'), t), 'error');
        } finally {
            await onChanged();
            setSending(null);
        }
    };

    /** What it led to is read from the ticket itself: «Мы сообщили мастеру и владельцу…» comes instead of the button. */
    const here = async () => {
        setSending('here');
        try {
            await sayHere(entry.id);
        } catch (error) {
            showToast(queueErrorMessage(error, t('queue.client.here.error'), t), 'error');
        } finally {
            await onChanged();
            setSending(null);
        }
    };

    return (
        <View style={styles.stack}>
            <View style={[styles.hero, called ? styles.heroCalled : null]} testID="my-queue-ticket">
                <Badge label={t('queue.desk.queue')} icon="people-outline" tone={active ? 'accent' : 'neutral'} />
                {active ? (
                    <Text style={styles.headline} accessibilityRole="header" accessibilityLiveRegion="polite" testID="my-queue-headline">
                        {goesInNow(entry) ? t('queue.client.ticket.goNow') : ticketHeadline(entry, t)}
                    </Text>
                ) : (
                    <Text style={styles.closed} accessibilityRole="header" accessibilityLiveRegion="polite" testID="my-queue-closed">
                        {closedText(entry, t)}
                    </Text>
                )}
                {!active && (entry.here_at || entry.here_until) ? (
                    <Text style={styles.fact} accessibilityLiveRegion="polite" testID="my-queue-here-text">
                        {t(entry.here_at ? 'queue.client.here.done' : 'queue.client.here.hint')}
                    </Text>
                ) : null}
                {active && time ? (
                    <View style={styles.timeRow}>
                        <Ionicons name="time-outline" size={18} color={colors.text.secondary} accessible={false} importantForAccessibility="no" />
                        <Text style={styles.time}>{time}</Text>
                    </View>
                ) : null}
                {facts.map((text) => <Text key={text} style={styles.fact}>{text}</Text>)}
            </View>
            {!active && entry.here_until ? (
                <Button
                    title={t('queue.client.here.button')}
                    onPress={() => void here()}
                    loading={sending === 'here'}
                    disabled={sending !== null}
                    fullWidth
                    testID="my-queue-here"
                />
            ) : null}
            {waiting && !entry.fits_today ? (
                <View testID="my-queue-not-today">
                    <FeedbackBanner variant="warning" message={t('queue.client.ticket.notToday')} />
                </View>
            ) : null}
            {waiting && entry.told_by ? <ToldBy by={entry.told_by} onEnabled={onChanged} /> : null}

            <ListGroup>
                {entry.staff?.name ? <KeyValueRow label={t('queue.addSheet.master')} value={formatStaffName(entry.staff.name, locale)} /> : null}
                {entry.business?.name ? <KeyValueRow label={t('queue.client.ticket.salon')} value={entry.business.name} /> : null}
                {entry.branch?.name ? (
                    <KeyValueRow
                        label={t('queue.branch')}
                        value={formatStaffName(entry.branch.name, locale)}
                        detail={shortAddress(entry.branch.address)}
                    />
                ) : null}
                {services ? <KeyValueRow label={t('queue.addSheet.services')} value={services} /> : null}
            </ListGroup>

            {canLeave ? (
                <Button
                    title={t('queue.client.leave.button')}
                    onPress={() => void leave()}
                    variant="ghost"
                    loading={sending === 'leave'}
                    disabled={sending !== null}
                    fullWidth
                    textStyle={styles.leaveText}
                    testID="my-queue-leave"
                />
            ) : null}
            {!active && entry.business?.slug ? (
                <Button
                    title={t('queue.client.ticket.openSalon')}
                    onPress={() => navigation.navigate('Business', { slug: entry.business!.slug!, previewName: entry.business!.name })}
                    variant="outline"
                    fullWidth
                    testID="my-queue-salon"
                />
            ) : null}
        </View>
    );
}

/** How the client will hear «подходите». Whoever nothing reaches is asked to switch the notifications on: the salon calls once. */
function ToldBy({ by, onEnabled }: { by: QueueToldBy; onEnabled: () => unknown }) {
    const { user } = useAuth();
    const { t } = useLanguage();
    const { enable, busy } = useEnablePush(user?.id);

    if (by !== 'none') {
        return <Text style={styles.told} testID="my-queue-told">{t(by === 'app' ? 'queue.client.told.app' : 'queue.client.told.telegram')}</Text>;
    }
    return (
        <View testID="my-queue-not-told">
            <FeedbackBanner
                variant="info"
                message={t('queue.client.told.none')}
                action={(
                    <Button
                        title={t('push.offer.button')}
                        onPress={() => { void enable().then((on) => { if (on) onEnabled(); }); }}
                        size="sm"
                        loading={busy}
                        disabled={busy}
                        testID="my-queue-enable-push"
                    />
                )}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    stack: { gap: space.lg },
    told: { ...typeScale.body, color: colors.text.secondary },
    hero: { gap: space.md, alignItems: 'flex-start' },
    heroCalled: {
        padding: space.lg,
        borderRadius: radii.card,
        borderWidth: 1,
        borderColor: colors.tone.success.border,
        backgroundColor: colors.tone.success.bg,
    },
    headline: { ...typeScale.display, color: colors.text.primary, fontVariant: ['tabular-nums'] },
    leaveText: { color: colors.tone.danger.fg },
    closed: { ...typeScale.title, color: colors.text.primary },
    timeRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    time: { ...typeScale.headline, color: colors.text.secondary },
    fact: { ...typeScale.body, color: colors.text.secondary },
});
