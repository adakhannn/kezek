import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { DayOffBooking, DayOffCell, DayOffMasterBoard, DayOffWeek } from '@shared-client/dayOff';

import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import Screen from '../../components/ui/Screen';
import ScreenIntro from '../../components/ui/ScreenIntro';
import Section from '../../components/ui/Section';
import Sheet from '../../components/ui/Sheet';
import { SkeletonList } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useToast } from '../../contexts/ToastContext';
import { useCurrentStaff } from '../../hooks/useCurrentStaff';
import { translatePlural, useLanguage } from '../../i18n';
import {
    dayOffDayLabel,
    dayOffErrorText,
    dayOffFailure,
    dayOffHiddenReason,
    dayOffInstant,
    dayOffWeekRange,
    refusalBookingLine,
    refusalBookings,
    refusalOccupants,
    retryDayOffRead,
} from '../../lib/dayOff';
import { errorHaptic, successHaptic } from '../../lib/haptics';
import { subscribeToDayOffPushes } from '../../lib/pushNotifications';
import type { RootStackParamList } from '../../navigation/types';
import { cancelDayOff, fetchStaffDaysOff, pickDayOff, staffDaysOffKeys } from './api';
import { boardWeeks, cellView, isReadOnlyMode } from './dayOffCells';

type Navigation = NativeStackNavigationProp<RootStackParamList, 'StaffDaysOff'>;

/** Bookings that stand in the way of a day off: from a refusal (with times) or from the board (a count). */
type BookingsSheet = { date: string; bookings: DayOffBooking[]; count: number };

/**
 * «Выходные» of the master (day-off SPEC v3 §2, §4.6; the website's /staff/schedule block): next week's
 * seven days to pick, cancel or change (cancel, then pick), the quota left, «откроется …» before the
 * window and the current week read-only. Colleagues are named on the days they take («Отсутствует: имя»,
 * never the reason). A server without the feature (503) or a business with it off (403) gets a calm state.
 */
export default function StaffDaysOffScreen() {
    const navigation = useNavigation<Navigation>();
    const route = useRoute<RouteProp<RootStackParamList, 'StaffDaysOff'>>();
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const currentStaff = useCurrentStaff();
    const [busyDate, setBusyDate] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [bookingsSheet, setBookingsSheet] = useState<BookingsSheet | null>(null);

    // A push names the card it is about (a master in several businesses): use it when it is one of ours.
    const requested = route.params?.staffId;
    const card = (requested ? currentStaff.staffRecords.find((record) => record.id === requested) : undefined) ?? currentStaff.staffInfo;
    const staffId = card?.id ?? null;

    const board = useQuery({
        queryKey: staffDaysOffKeys.board(staffId),
        queryFn: () => fetchStaffDaysOff(staffId as string),
        enabled: !!staffId,
        retry: retryDayOffRead,
    });
    const { refetch } = board;

    useEffect(() => subscribeToDayOffPushes(() => void refetch()), [refetch]);

    const refresh = async () => {
        setRefreshing(true);
        try {
            await refetch();
        } finally {
            setRefreshing(false);
        }
    };

    if (currentStaff.isLoading || (!!staffId && board.isLoading)) {
        return (
            <Screen testID="staff-days-off-loading">
                <SkeletonList rows={7} avatar={false} />
            </Screen>
        );
    }

    if (!card) {
        return (
            <Screen>
                {currentStaff.needsSelection ? (
                    <EmptyState
                        icon="briefcase-outline"
                        title={t('staff.chooseBusinessOnTab', { tab: t('nav.staffTab') })}
                        action={<Button title={t('staff.openTab', { tab: t('nav.staffTab') })} onPress={() => navigation.navigate('Main', { screen: 'Staff' })} fullWidth />}
                    />
                ) : (
                    <EmptyState icon="briefcase-outline" title={t('staff.notStaff')} message={t('staff.workspace.notStaffMessage')} />
                )}
            </Screen>
        );
    }

    if (board.error && !board.data) {
        const hidden = dayOffHiddenReason(board.error);
        if (hidden) {
            return (
                <Screen refreshing={refreshing} onRefresh={refresh} testID={`staff-days-off-${hidden}`}>
                    <EmptyState
                        icon="calendar-outline"
                        title={t(hidden === 'disabled' ? 'staffDaysOff.disabledTitle' : 'staffDaysOff.unavailableTitle')}
                        message={t(hidden === 'disabled' ? 'staffDaysOff.disabledMessage' : 'staffDaysOff.unavailableMessage')}
                    />
                </Screen>
            );
        }
        return (
            <Screen refreshing={refreshing} onRefresh={refresh}>
                <ErrorState title={t('staffDaysOff.loadError')} onRetry={() => void refetch()} testID="staff-days-off-error" />
            </Screen>
        );
    }

    const data = board.data as DayOffMasterBoard;
    const tz = data.window.timeZone;
    const { current, next } = boardWeeks(data);
    const readOnly = isReadOnlyMode(data);
    const groupBranches = next.group && next.group.branches.length > 1 ? next.group.branches.map((branch) => branch.name) : [];
    const opens = dayOffInstant(data.window.opensAt, tz, t);
    const hasMineNext = next.days.some((cell) => cell.state === 'mine');
    const businessName = currentStaff.staffRecords.length > 1 ? card.business?.name : null;

    const afterWrite = async () => {
        await queryClient.invalidateQueries({ queryKey: staffDaysOffKeys.board(staffId) });
        // The master's own schedule shows the day as an absence.
        void queryClient.invalidateQueries({ queryKey: ['staff-schedule'] });
    };

    const handleRefusal = async (error: unknown, date: string) => {
        errorHaptic();
        const failure = dayOffFailure(error);
        if (dayOffHiddenReason(error)) {
            await refetch();
            return;
        }
        if (failure.code === 'day_off_has_bookings') {
            const bookings = refusalBookings(failure.details);
            setBookingsSheet({ date, bookings, count: bookings.length });
            return;
        }
        if (failure.code === 'day_off_taken') {
            const name = refusalOccupants(failure.details)[0]?.name;
            showToast(name ? t('staffDaysOff.takenToast', { name }) : t('staffDaysOff.error.taken'), 'warning');
        } else {
            showToast(dayOffErrorText(failure, t, tz), 'error');
        }
        // Any refusal means the board on screen is out of date.
        await refetch();
    };

    const pick = async (cell: DayOffCell) => {
        const date = dayOffDayLabel(cell.date, t);
        const accepted = await confirm({
            title: t('staffDaysOff.pickTitle', { date }),
            message: t('staffDaysOff.pickBody'),
            confirmLabel: t('staffDaysOff.pickAction'),
            cancelLabel: t('cabinet.ui.cancel'),
        });
        if (!accepted || !staffId) return;
        setBusyDate(cell.date);
        try {
            await pickDayOff(staffId, cell.date);
            successHaptic();
            showToast(t('staffDaysOff.picked', { date }), 'success');
            await afterWrite();
        } catch (error) {
            await handleRefusal(error, cell.date);
        } finally {
            setBusyDate(null);
        }
    };

    const cancel = async (cell: DayOffCell) => {
        if (!cell.mine || !staffId) return;
        const date = dayOffDayLabel(cell.date, t);
        const accepted = await confirm({
            title: t('staffDaysOff.cancelTitle', { date }),
            message: t('staffDaysOff.changeHint'),
            confirmLabel: t('staffDaysOff.cancelAction'),
            cancelLabel: t('staffDaysOff.keepAction'),
            variant: 'danger',
        });
        if (!accepted) return;
        setBusyDate(cell.date);
        try {
            await cancelDayOff(staffId, cell.mine.claimId);
            showToast(t('staffDaysOff.cancelled', { date }), 'success');
            await afterWrite();
        } catch (error) {
            await handleRefusal(error, cell.date);
        } finally {
            setBusyDate(null);
        }
    };

    const renderWeek = (week: DayOffWeek) => (
        <ListGroup testID={`days-off-week-${week.weekStart}`}>
            {week.days.map((cell) => {
                const view = cellView(cell, week, staffId, t);
                const onPress = busyDate ? undefined
                    : view.action === 'pick' ? () => void pick(cell)
                        : view.action === 'cancel' ? () => void cancel(cell)
                            : view.action === 'bookings' ? () => setBookingsSheet({ date: cell.date, bookings: [], count: cell.bookingsCount })
                                : undefined;
                return (
                    <ListRow
                        key={cell.date}
                        icon={view.icon}
                        iconTone={view.tone}
                        title={dayOffDayLabel(cell.date, t)}
                        subtitle={view.lines.join('\n')}
                        subtitleNumberOfLines={6}
                        onPress={onPress}
                        chevron={false}
                        disabled={busyDate === cell.date}
                        accessibilityHint={view.action === 'pick' ? t('staffDaysOff.pickAction')
                            : view.action === 'cancel' ? t('staffDaysOff.cancelAction') : undefined}
                        trailing={view.action === 'pick' ? (
                            <Text style={styles.action}>{t('staffDaysOff.pickAction')}</Text>
                        ) : view.action === 'cancel' ? (
                            <Ionicons name="close-circle-outline" size={22} color={colors.tone.danger.fg} />
                        ) : undefined}
                        testID={`days-off-day-${cell.date}`}
                    />
                );
            })}
        </ListGroup>
    );

    return (
        <Screen refreshing={refreshing} onRefresh={refresh} testID="staff-days-off-screen">
            {businessName ? <ScreenIntro>{businessName}</ScreenIntro> : null}

            <View style={styles.summary} testID="staff-days-off-summary">
                {readOnly ? (
                    <Note icon="lock-closed-outline" text={t('staffDaysOff.fixedMode')} strong />
                ) : (
                    <>
                        <Text style={styles.quota}>{t('staffDaysOff.quota', { used: next.used, quota: data.quotaPerWeek })}</Text>
                        <Note
                            icon={data.window.isOpen ? 'time-outline' : 'hourglass-outline'}
                            text={data.window.isOpen ? t('staffDaysOff.openUntil') : t('staffDaysOff.opensAt', opens)}
                        />
                    </>
                )}
                {groupBranches.length ? (
                    <Note icon="git-merge-outline" text={t('staffDaysOff.groupNote', { branches: groupBranches.join(', ') })} />
                ) : null}
                {hasMineNext && next.editable ? <Note icon="swap-horizontal-outline" text={t('staffDaysOff.changeHint')} /> : null}
            </View>

            <Section title={t('staffDaysOff.nextWeek')} caption={dayOffWeekRange(next.weekStart, t)}>
                {renderWeek(next)}
            </Section>

            <Section title={t('staffDaysOff.thisWeek')} caption={`${dayOffWeekRange(current.weekStart, t)} · ${t('staffDaysOff.frozenNote')}`}>
                {renderWeek(current)}
            </Section>

            <Sheet
                visible={!!bookingsSheet}
                onClose={() => setBookingsSheet(null)}
                title={t('staffDaysOff.bookingsTitle')}
                testID="days-off-bookings-sheet"
            >
                {bookingsSheet ? (
                    <View style={styles.sheet}>
                        <Text style={styles.sheetDay}>{dayOffDayLabel(bookingsSheet.date, t)}</Text>
                        {bookingsSheet.count > 0 ? (
                            <Text style={styles.sheetText}>{translatePlural(t, 'staffDaysOff.bookings', bookingsSheet.count)}</Text>
                        ) : null}
                        {bookingsSheet.bookings.map((booking) => (
                            <Text key={booking.id} style={styles.booking}>{refusalBookingLine(booking, tz)}</Text>
                        ))}
                        <Text style={styles.sheetText}>{t('staffDaysOff.bookingsHint')}</Text>
                    </View>
                ) : null}
            </Sheet>
        </Screen>
    );
}

function Note({ icon, text, strong }: { icon: keyof typeof Ionicons.glyphMap; text: string; strong?: boolean }) {
    return (
        <View style={styles.note}>
            <Ionicons name={icon} size={16} color={strong ? colors.text.primary : colors.text.secondary} />
            <Text style={strong ? styles.noteStrong : styles.noteText}>{text}</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    summary: { gap: space.sm, padding: space.lg, borderRadius: radii.card, backgroundColor: colors.surface.card },
    quota: { ...typeScale.headline, color: colors.text.primary, fontVariant: ['tabular-nums'] },
    note: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
    noteText: { ...typeScale.callout, color: colors.text.secondary, flex: 1 },
    noteStrong: { ...typeScale.bodyStrong, color: colors.text.primary, flex: 1 },
    action: { ...typeScale.button, color: colors.accent.text },
    sheet: { gap: space.md, paddingBottom: space.lg },
    sheetDay: { ...typeScale.bodyStrong, color: colors.text.primary },
    sheetText: { ...typeScale.body, color: colors.text.secondary },
    booking: { ...typeScale.body, color: colors.text.primary, fontVariant: ['tabular-nums'] },
});
