import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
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
import { useScreenFocused } from '../../hooks/useScreenFocused';
import { useLanguage } from '../../i18n';
import { subscribeToQueuePushes } from '../../lib/pushNotifications';
import type { RootStackParamList } from '../../navigation/types';
import { shortAddress } from '../../utils/address';
import { formatStaffName, getServiceName } from '../../utils/i18n';
import {
    closedText,
    fetchMyQueue,
    isActiveEntry,
    leaveQueue,
    myQueueKey,
    pickEntry,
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
 * the expected time in the salon's zone, the master, the branch with its address and the services; «Мастер
 * готов — подходите» on the success tint; «Выйти из очереди» after a confirmation. A ticket closed in the
 * last 30 minutes says why. Opened from the join, a client queue push (kezek://my-queue/<entryId>) and «Мои записи».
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
                    action={<Button title={t('queue.client.ticket.findSalon')} onPress={() => navigation.navigate('Main', { screen: 'Home' })} variant="outline" fullWidth />}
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
            <QueueTicket entry={entry} onChanged={() => void refetch()} />
        </Screen>
    );
}

export function QueueTicket({ entry, onChanged }: { entry: ClientQueueEntry; onChanged: () => void }) {
    const navigation = useNavigation<Navigation>();
    const { t, locale } = useLanguage();
    const { confirm } = useConfirm();
    const { showToast } = useToast();
    const [leaving, setLeaving] = useState(false);
    const active = isActiveEntry(entry);
    const called = entry.status === 'called';
    const time = ticketTime(entry);
    const services = entry.services.map((service) => getServiceName(service, locale)).filter(Boolean).join(', ');
    const canLeave = entry.status === 'waiting' || entry.status === 'called';

    const leave = async () => {
        const ok = await confirm({
            title: t('queue.client.leave.title'),
            message: t('queue.client.leave.message'),
            confirmLabel: t('queue.client.leave.confirm'),
            cancelLabel: t('queue.cancel'),
            variant: 'danger',
        });
        if (!ok) return;
        setLeaving(true);
        try {
            await leaveQueue(entry.id);
            showToast(t('queue.client.leave.done'), 'success');
        } catch (error) {
            showToast(queueErrorMessage(error, t('queue.client.leave.error'), t), 'error');
        } finally {
            setLeaving(false);
            onChanged();
        }
    };

    return (
        <View style={styles.stack}>
            <View style={[styles.hero, called ? styles.heroCalled : null]} testID="my-queue-ticket">
                <Badge label={t('queue.desk.queue')} icon="people-outline" tone={active ? 'accent' : 'neutral'} />
                {active ? (
                    <Text style={styles.headline} accessibilityRole="header" accessibilityLiveRegion="polite" testID="my-queue-headline">
                        {ticketHeadline(entry, t)}
                    </Text>
                ) : (
                    <Text style={styles.closed} accessibilityRole="header" accessibilityLiveRegion="polite" testID="my-queue-closed">
                        {closedText(entry, t)}
                    </Text>
                )}
                {active && time ? (
                    <View style={styles.timeRow}>
                        <Ionicons name="time-outline" size={18} color={colors.text.secondary} accessible={false} importantForAccessibility="no" />
                        <Text style={styles.time}>
                            {entry.status === 'serving' ? t('queue.entry.servingSince', { time }) : t('queue.client.ticket.eta', { time })}
                        </Text>
                    </View>
                ) : null}
            </View>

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
                    loading={leaving}
                    disabled={leaving}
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

const styles = StyleSheet.create({
    stack: { gap: space.lg },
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
});
