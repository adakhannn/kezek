import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CancelReason } from '@core-domain/booking';
import { isCorrectable } from '@shared-client/bookingCorrection';
import { resolveBusinessTimeZone } from '@shared-client/timezone';
import { formatVisitWhen } from '@shared-client/visitFormat';

import BookingHistorySection, { bookingHistoryKey } from '../../../components/BookingHistorySection';
import BookingTeamActions from '../../../components/BookingTeamActions';
import { useCancelReason } from '../../../components/CancelReasonSheet';
import ClientContactActions from '../../../components/ClientContactActions';
import ClientNoteRow from '../../../components/ClientNoteRow';
import { useCorrectStatus } from '../../../components/CorrectStatusSheet';
import Card from '../../../components/ui/Card';
import EmptyState from '../../../components/ui/EmptyState';
import ListRow, { KeyValueRow, ListGroup } from '../../../components/ui/ListRow';
import Screen from '../../../components/ui/Screen';
import Section from '../../../components/ui/Section';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useToast } from '../../../contexts/ToastContext';
import { useNow } from '../../../hooks/useNow';
import { useLanguage } from '../../../i18n';
import { getErrorMessage } from '../../../lib/errors';
import type { RootStackParamList } from '../../../navigation/types';
import { formatDate, formatTime } from '../../../utils/format';
import { formatBookingPrice } from '../../booking/bookingFormat';
import { runManagerBookingAction } from '../../dashboard/managerBookings';
import type { ManagerBookingAction } from '../../dashboard/types';
import { BookingStatusPill } from '../../staff/bookingStatusPill';
import PinnedNotesNotice from '../clients/PinnedNotesNotice';
import { pinnedText, usePinnedNotes } from '../clients/clientNotes';
import { clientCardRef, clientKeyOf } from '../clients/clientsData';
import { LoadError, ScreenSkeleton, ui } from '../opsKit/ui';
import {
    bookingRowActions,
    MANAGER_ACTION_CONFIRM,
    MANAGER_ACTION_DONE,
    MANAGER_ACTION_LABEL,
} from './BookingRowActions';
import { fetchBookingOptions, fetchDashboardBooking } from './bookingsData';
import { bookingClientLabel, bookingServiceNames } from './bookingsQuery';
import { useStaffNamesakeNotes } from './staffNames';
import { invalidateBookingEverywhere } from '../../../lib/bookingQueryKeys';

const ACTION_ICON: Record<ManagerBookingAction, keyof typeof Ionicons.glyphMap> = {
    confirm: 'checkmark-circle-outline',
    attended: 'person-add-outline',
    no_show: 'person-remove-outline',
    cancel: 'close-circle-outline',
};

export const manageBookingDetailsKey = (bizId: string, bookingId: string) => ['manage-booking-details', bizId, bookingId] as const;

/**
 * One booking in the business cabinet (the website's /dashboard/bookings card): the visit, the
 * client with contacts, the master and branch, and what the owner or manager may do with it now
 * (confirm, mark attended / no-show, cancel; the domain rules of the list; for a day after the visit, correct a wrong mark). The client's screen
 * (BookingDetails) stays for the client and the master's push.
 */
export default function ManageBookingDetailsScreen() {
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageBookingDetails'>>();
    const { bizId, bookingId } = params;
    const timezone = resolveBusinessTimeZone(params.tz);
    const { t, locale } = useLanguage();
    const { confirm } = useConfirm();
    const { askReason, sheet } = useCancelReason();
    const { correctStatus, sheet: correctionSheet } = useCorrectStatus(bookingId);
    const { showToast } = useToast();
    const { now } = useNow();
    const queryClient = useQueryClient();
    const [refreshing, setRefreshing] = useState(false);

    const booking = useQuery({
        queryKey: manageBookingDetailsKey(bizId, bookingId),
        queryFn: () => fetchDashboardBooking(bizId, bookingId),
    });
    // The branches and masters of the business (cached by the bookings screen): branch name and namesakes.
    const options = useQuery({
        queryKey: ['manage-booking-options', bizId],
        queryFn: () => fetchBookingOptions(bizId),
    });
    // «Важно»: the pinned notes of this booking's client (client card step 2).
    const pinned = usePinnedNotes(bizId, [bookingId]);
    const staffNotes = useStaffNamesakeNotes(bizId, options.data?.staff ?? [], options.data?.branches ?? []);

    const action = useMutation({
        mutationFn: ({ kind, reason }: { kind: ManagerBookingAction; reason?: CancelReason }) => runManagerBookingAction(bookingId, kind, reason),
        onSuccess: (_result, { kind }) => showToast(t(MANAGER_ACTION_DONE[kind]), 'success'),
        onError: (error) => showToast(getErrorMessage(error, t('ops.bookings.actions.error'), t), 'error'),
        onSettled: () => invalidateBookingEverywhere(queryClient),
    });

    if (booking.isLoading) return <ScreenSkeleton testID="manage-booking-details-loading" />;
    if (booking.error) {
        return <LoadError screen title={t('ops.bookings.details.loadError')} onRetry={() => void booking.refetch()} />;
    }
    const row = booking.data;
    if (!row) {
        return (
            <Screen>
                <EmptyState icon="search-outline" title={t('ops.bookings.details.notFound')} message={t('ops.bookings.details.notFoundHint')} />
            </Screen>
        );
    }

    const run = async (kind: ManagerBookingAction) => {
        if (kind === 'cancel') {
            const reason = await askReason();
            if (reason) action.mutate({ kind, reason });
            return;
        }
        const accepted = await confirm({
            title: t(MANAGER_ACTION_CONFIRM[kind].title),
            message: t(MANAGER_ACTION_CONFIRM[kind].message),
            confirmLabel: t(MANAGER_ACTION_LABEL[kind]),
            cancelLabel: t('ops.bookings.actions.back'),
            variant: kind === 'no_show' ? 'danger' : undefined,
        });
        if (accepted) action.mutate({ kind });
    };

    const onRefresh = async () => {
        setRefreshing(true);
        try {
            await Promise.all([booking.refetch(), queryClient.invalidateQueries({ queryKey: bookingHistoryKey(bookingId) })]);
        } finally {
            setRefreshing(false);
        }
    };

    const actions = bookingRowActions(row.status, row.start_at, now);
    const branchName = options.data?.branches.find((branch) => branch.id === row.branch_id)?.name ?? null;
    const staffNote = row.staff_id ? staffNotes.get(row.staff_id) : undefined;
    // The client card (step 1): an account, or a guest with a phone the server can normalise.
    const clientKey = clientKeyOf(row);
    const price = formatBookingPrice(row, t);
    const minutes = Math.round((new Date(row.end_at).getTime() - new Date(row.start_at).getTime()) / 60000);

    return (
        <Screen refreshing={refreshing} onRefresh={onRefresh} testID="manage-booking-details">
            <Card variant="accent" padding="md" style={styles.hero}>
                <View style={styles.heroTop}>
                    <Text style={styles.service}>{bookingServiceNames(row, locale) || t('cabinet.ui.serviceFallback')}</Text>
                    <BookingStatusPill status={row.status} />
                </View>
                <View style={styles.when}>
                    <Ionicons name="calendar-outline" size={18} color={colors.tone.accent.fg} />
                    <Text style={styles.date}>{formatDate(row.start_at, locale, timezone)}</Text>
                </View>
                <Text style={styles.time}>
                    {formatTime(row.start_at, timezone)}–{formatTime(row.end_at, timezone)}
                    {minutes > 0 ? ` · ${minutes} ${t('ops.bookings.min')}` : ''}
                </Text>
                {row.walk_in ? <Text style={styles.time} testID="manage-booking-walk-in">{t('queue.title')}</Text> : null}
            </Card>

            {/* A master's «Не смогу принять» waits for a decision: before the details. */}
            <BookingTeamActions bookingId={bookingId} startAt={row.start_at} timezone={timezone} ownActions openMove={params.move} />

            <Section gap={space.md}>
                <PinnedNotesNotice text={pinnedText(pinned, bookingId)} testID="manage-booking-pinned" />
                <ListGroup>
                    <KeyValueRow label={t('ops.bookings.client')} value={bookingClientLabel(row, t)} testID="manage-booking-client" />
                    <KeyValueRow
                        label={t('ops.bookings.list.master')}
                        value={`${row.staff_name || '—'}${staffNote ? ` · ${staffNote}` : ''}`}
                    />
                    {branchName ? <KeyValueRow label={t('ops.bookings.filters.branch')} value={branchName} /> : null}
                    {price ? <KeyValueRow label={t('booking.review.price')} value={price} testID="manage-booking-price" /> : null}
                    {row.client_note ? <ClientNoteRow label={t('booking.note.team')} text={row.client_note} testID="manage-booking-note" /> : null}
                    <KeyValueRow label={t('ops.bookings.details.number')} value={`#${row.id.slice(0, 8)}`} />
                </ListGroup>
                <ListGroup inset>
                    <ListRow
                        icon="person-circle-outline"
                        title={t('clientCard.open')}
                        subtitle={clientKey ? t('clientCard.open.hint') : t('clientCard.open.noPhone')}
                        subtitleNumberOfLines={2}
                        disabled={!clientKey}
                        onPress={() => { if (clientKey) navigation.navigate('ManageClientCard', { bizId, bizName: params.bizName, tz: params.tz ?? null, clientRef: clientCardRef(clientKey), bookingId }); }}
                        testID="manage-booking-client-card"
                    />
                </ListGroup>
                {row.client_phone?.trim() ? <ClientContactActions phone={row.client_phone} /> : (
                    <Text style={ui.muted} testID="manage-booking-no-phone">{t('ops.bookings.details.noPhone')}</Text>
                )}
            </Section>

            <Section title={t('ops.bookings.details.actions')}>
                {isCorrectable(row.correctable_until, now) ? (
                    <ListGroup inset>
                        <ListRow
                            icon="create-outline"
                            title={t('bookingCorrect.open')}
                            subtitle={t('bookingCorrect.until', { when: formatVisitWhen(row.correctable_until, null, locale, timezone) })}
                            onPress={() => correctStatus(row.status === 'paid' ? 'no_show' : 'paid')}
                            chevron={false}
                            testID="manage-booking-correct"
                        />
                    </ListGroup>
                ) : actions.length === 0 ? (
                    <View style={styles.notice} testID="manage-booking-final">
                        <Ionicons name="information-circle-outline" size={18} color={colors.tone.info.fg} />
                        <Text style={styles.noticeText}>{t('ops.bookings.details.final')}</Text>
                    </View>
                ) : (
                    <ListGroup inset>
                        {actions.map((kind) => (
                            <ListRow
                                key={kind}
                                icon={ACTION_ICON[kind]}
                                iconTone={kind === 'confirm' || kind === 'attended' ? 'success' : kind === 'no_show' ? 'warning' : undefined}
                                title={t(MANAGER_ACTION_LABEL[kind])}
                                onPress={() => void run(kind)}
                                disabled={action.isPending}
                                destructive={kind === 'cancel'}
                                chevron={false}
                                testID={`manage-booking-action-${kind}`}
                            />
                        ))}
                    </ListGroup>
                )}
            </Section>
            <BookingHistorySection bookingId={bookingId} timezone={timezone} />
            {sheet}
            {correctionSheet}
        </Screen>
    );
}

const styles = StyleSheet.create({
    hero: { gap: space.sm },
    heroTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: space.md },
    service: { ...typeScale.title, color: colors.text.primary, flex: 1 },
    when: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    date: { ...typeScale.bodyStrong, color: colors.text.primary },
    time: { ...typeScale.body, color: colors.text.secondary, fontVariant: ['tabular-nums'] },
    notice: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
    noticeText: { ...typeScale.callout, color: colors.text.secondary, flex: 1 },
});
