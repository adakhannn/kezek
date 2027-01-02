import { groupDayByMaster, masterDayEntries, type ElsewhereTime, type MasterDay } from '@shared-client/dayCalendar';
import { useMemo, useState } from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatInTimeZone } from 'date-fns-tz';

import { refreshBookingsToDecide } from '../../../components/bookingsToDecide';
import BookingsToDecideSection from '../../../components/BookingsToDecideSection';
import Avatar from '../../../components/ui/Avatar';
import Badge from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import ChipGroup from '../../../components/ui/ChipGroup';
import { DateNavigator } from '../../../components/ui/DateTimeFields';
import EmptyState from '../../../components/ui/EmptyState';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import ScreenList from '../../../components/ui/ScreenList';
import Section from '../../../components/ui/Section';
import { SkeletonList } from '../../../components/ui/Skeleton';
import { colors } from '../../../constants/colors';
import { radii, space, typeScale } from '../../../constants/theme';
import { useToast } from '../../../contexts/ToastContext';
import { useLanguage } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import { BookingStatusPill } from '../../staff/bookingStatusPill';
import { PinnedMark } from '../clients/PinnedNotesNotice';
import { usePinnedNotes } from '../clients/clientNotes';
import { toCsv } from '../opsKit/csv';
import { todayInTz } from '../opsKit/dates';
import { LoadError } from '../opsKit/ui';
import { fetchCalendarDay, fetchElsewhereTimes, type BookingOptions, type CalendarBooking } from './bookingsData';
import { bookingClientLabel, bookingServiceNames } from './bookingsQuery';

/** The website's CSV of the day: id, master id, start, end (business time) and status. */
export function calendarCsv(items: CalendarBooking[], timezone: string): string {
    return toCsv([
        ['id', 'staff_id', 'start_at', 'end_at', 'status'],
        ...items.map((item) => [
            item.id,
            item.staff_id ?? '',
            formatInTimeZone(new Date(item.start_at), timezone, 'yyyy-MM-dd HH:mm'),
            formatInTimeZone(new Date(item.end_at), timezone, 'yyyy-MM-dd HH:mm'),
            item.status,
        ]),
    ]);
}

/** The start time in a fixed tinted column, so the rows of a master line up like a timetable. */
export function TimeBox({ start }: { start: string }) {
    return (
        <View style={styles.time}>
            <Text style={styles.timeStart}>{start}</Text>
        </View>
    );
}

const NO_GROUPS: MasterDay<CalendarBooking>[] = [];
const NO_TIMES: ElsewhereTime[] = [];

export default function BookingsCalendarTab({
    bizId, timezone, options, staffNotes,
}: { bizId: string; timezone: string; options: BookingOptions; staffNotes: ReadonlyMap<string, string> }) {
    const { t, locale } = useLanguage();
    const { showToast } = useToast();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const [date, setDate] = useState(() => todayInTz(timezone));
    const [branchId, setBranchId] = useState('all');
    const [refreshing, setRefreshing] = useState(false);
    const queryClient = useQueryClient();
    const query = useQuery({
        queryKey: ['manage-calendar-day', bizId, date],
        queryFn: () => fetchCalendarDay(bizId, date, timezone),
    });

    // A remark to the day: without an answer the bookings are shown as they are.
    const elsewhere = useQuery({
        queryKey: ['manage-calendar-elsewhere', bizId, date],
        queryFn: () => fetchElsewhereTimes(bizId, date, timezone),
    });
    const times = elsewhere.data ?? NO_TIMES;

    const groups = useMemo(
        () => groupDayByMaster(options.staff, query.data ?? [], branchId === 'all' ? null : branchId),
        [options.staff, query.data, branchId],
    );
    // «Важно»: one pinned-notes call for the bookings shown.
    const pinned = usePinnedNotes(bizId, groups.flatMap((group) => group.bookings.map((booking) => booking.id)));

    const exportCsv = async () => {
        if (!query.data) return;
        try {
            await Share.share({ title: `bookings-${date}.csv`, message: calendarCsv(query.data, timezone) });
        } catch {
            showToast(t('ops.bookings.calendar.exportError'), 'error');
        }
    };

    const onRefresh = async () => {
        setRefreshing(true);
        refreshBookingsToDecide(queryClient);
        try { await Promise.all([query.refetch(), elsewhere.refetch()]); } finally { setRefreshing(false); }
    };

    // One row of the list is a master with the day's visits.
    const renderGroup = ({ member, bookings }: MasterDay<CalendarBooking>) => (
        <ListGroup testID={`calendar-staff-${member.id}`}>
            <ListRow
                leading={<Avatar name={member.full_name} size={40} />}
                title={member.full_name}
                // Namesakes always get their branch (or contact); with all branches shown, every
                // master's branch tells apart who works where.
                subtitle={staffNotes.get(member.id) ?? (branchId === 'all' && options.branches.length > 1
                    ? options.branches.find((branch) => branch.id === member.branch_id)?.name
                    : undefined)}
                trailing={bookings.length > 0
                    ? <Badge label={String(bookings.length)} tone="accent" size="md" />
                    : times.some((time) => time.staff_id === member.id) ? undefined : <Badge label={t('ops.bookings.calendar.free')} tone="neutral" />}
            />
            {masterDayEntries(member.id, bookings, times).map(({ booking, elsewhere: time }) => {
                if (!booking) {
                    const [from, to] = [time.start_at, time.end_at].map((value) => formatInTimeZone(new Date(value), timezone, 'HH:mm'));
                    return (
                        <ListRow
                            key={`elsewhere-${time.start_at}`}
                            leading={<TimeBox start={from} />}
                            title={t('ops.bookings.calendar.elsewhere')}
                            subtitle={`${from}–${to}`}
                            testID={`calendar-elsewhere-${member.id}`}
                        />
                    );
                }
                const start = formatInTimeZone(new Date(booking.start_at), timezone, 'HH:mm');
                const end = formatInTimeZone(new Date(booking.end_at), timezone, 'HH:mm');
                const client = bookingClientLabel(booking, t);
                return (
                    <ListRow
                        key={booking.id}
                        leading={<TimeBox start={start} />}
                        // The visit (service) and who it is for, never the bare id.
                        title={bookingServiceNames(booking, locale) || client}
                        subtitle={[`${start}–${end}`, client, booking.walk_in ? t('queue.title') : null].filter(Boolean).join(' · ')}
                        numberOfLines={2}
                        trailing={pinned[booking.id] ? (
                            <View style={styles.trailing}>
                                <PinnedMark testID={`calendar-pinned-${booking.id}`} />
                                <BookingStatusPill status={booking.status} />
                            </View>
                        ) : <BookingStatusPill status={booking.status} />}
                        onPress={() => navigation.navigate('ManageBookingDetails', { bizId, tz: timezone, bookingId: booking.id })}
                        accessibilityHint={t('ops.bookings.calendar.openBooking')}
                        testID={`calendar-booking-${booking.id}`}
                    />
                );
            })}
        </ListGroup>
    );

    const header = (
        <>
            <BookingsToDecideSection bizId={bizId} timezone={timezone} />
            <Section gap={space.md}>
                <DateNavigator value={date} onChange={setDate} timeZone={timezone} testID="calendar-date" />
                {options.branches.length > 1 ? (
                    <ChipGroup
                        options={[{ key: 'all', label: t('ops.bookings.allBranches') }, ...options.branches.map((branch) => ({ key: branch.id, label: branch.name }))]}
                        value={branchId}
                        onChange={setBranchId}
                        accessibilityLabel={t('ops.bookings.calendar.branchFilter')}
                        testID="calendar-branch"
                    />
                ) : null}
            </Section>

            <Section
                title={t('ops.bookings.calendar.staffTitle')}
                actionLabel={query.data && query.data.length > 0 ? t('ops.bookings.calendar.exportCsv') : undefined}
                onAction={query.data && query.data.length > 0 ? () => void exportCsv() : undefined}
            >
                {query.isLoading ? (
                    <SkeletonList rows={3} testID="calendar-loading" />
                ) : query.error ? (
                    <LoadError title={t('ops.bookings.calendar.loadError')} onRetry={() => void query.refetch()} />
                ) : groups.length === 0 ? (
                    <EmptyState
                        compact
                        icon="people-outline"
                        title={t(branchId === 'all' ? 'ops.bookings.calendar.noStaff' : 'ops.bookings.calendar.noStaffInBranch')}
                        message={t(branchId === 'all' ? 'ops.bookings.calendar.noStaffHint' : 'ops.bookings.calendar.noStaffInBranchHint')}
                        action={(
                            <Button
                                title={t('manageStaff.staff.new.byName.submit')}
                                onPress={() => navigation.navigate('ManageStaffNew', { bizId, tz: timezone })}
                                variant="outline"
                                testID="calendar-add-staff"
                            />
                        )}
                    />
                ) : null}
            </Section>
        </>
    );

    return (
        <ScreenList
            data={query.isLoading || query.error ? NO_GROUPS : groups}
            keyExtractor={(group) => group.member.id}
            renderItem={renderGroup}
            header={header}
            refreshing={refreshing}
            onRefresh={onRefresh}
            testID="bookings-calendar-tab"
        />
    );
}

const styles = StyleSheet.create({
    time: {
        width: 56,
        paddingVertical: space.sm,
        borderRadius: radii.md,
        backgroundColor: colors.tone.accent.bg,
        alignItems: 'center',
    },
    trailing: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
    timeStart: { ...typeScale.bodyStrong, color: colors.tone.accent.fg, fontVariant: ['tabular-nums'] },
});
