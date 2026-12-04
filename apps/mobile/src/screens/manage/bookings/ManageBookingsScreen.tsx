import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRoute, type RouteProp } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import SegmentedTabs from '../../../components/SegmentedTabs';
import { colors } from '../../../constants/colors';
import { layout, space } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import { useCurrentBusinessReady } from '../opsKit/format';
import { LoadError, ScreenSkeleton } from '../opsKit/ui';
import BookingsCalendarTab from './BookingsCalendarTab';
import { fetchBookingOptions, type BranchOption, type StaffOption } from './bookingsData';
import BookingsListTab from './BookingsListTab';
import DeskTab from './DeskTab';
import { useStaffNamesakeNotes } from './staffNames';

export type BookingsTab = 'calendar' | 'list' | 'desk';

const NO_STAFF: StaffOption[] = [];
const NO_BRANCHES: BranchOption[] = [];

/**
 * The website's /dashboard/bookings: the day calendar by master, the list with search, filters,
 * presets and status actions, and the desk: QuickDesk (an internal booking for a client at the desk) and the
 * live queue when the business turned it on.
 */
export default function ManageBookingsScreen() {
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageBookings'>>();
    const { t } = useLanguage();
    // A queue push (docs/WALK_IN_QUEUE.md §7) opens the reception with its live queue.
    const [tab, setTab] = useState<BookingsTab>(params.tab ?? 'calendar');
    const business = useCurrentBusinessReady(params.bizId);
    const timezone = resolveBusinessTimeZone(params.tz);
    const options = useQuery({
        queryKey: ['manage-booking-options', params.bizId],
        queryFn: () => fetchBookingOptions(params.bizId),
        enabled: business.ready,
    });
    // Two masters with one name get a second line (branch, or contact) in every picker of the tabs.
    const staffNotes = useStaffNamesakeNotes(params.bizId, options.data?.staff ?? NO_STAFF, options.data?.branches ?? NO_BRANCHES);

    if (business.error) return <LoadError screen title={t('manager.manage.selectError')} onRetry={business.retry} />;
    if (!business.ready || options.isLoading) return <ScreenSkeleton testID="manage-bookings-loading" />;
    if (options.error || !options.data) return <LoadError screen title={t('ops.bookings.optionsError')} onRetry={() => void options.refetch()} />;

    return (
        <View style={styles.page} testID="manage-bookings-screen">
            {/* The tabs stay on top; each tab scrolls under them with the page gutter. */}
            <View style={styles.tabs}>
                <SegmentedTabs
                    tabs={[
                        { key: 'calendar', label: t('ops.bookings.tabs.calendar') },
                        { key: 'list', label: t('ops.bookings.tabs.list') },
                        { key: 'desk', label: t('ops.bookings.tabs.desk') },
                    ]}
                    value={tab}
                    onChange={setTab}
                    testID="manage-bookings-tabs"
                />
            </View>
            {tab === 'calendar' ? (
                <BookingsCalendarTab bizId={params.bizId} timezone={timezone} options={options.data} staffNotes={staffNotes} />
            ) : tab === 'list' ? (
                <BookingsListTab bizId={params.bizId} timezone={timezone} branches={options.data.branches} staffNotes={staffNotes} />
            ) : (
                <DeskTab bizId={params.bizId} timezone={timezone} options={options.data} staffNotes={staffNotes} initialView={params.deskView} />
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.surface.page },
    tabs: { paddingHorizontal: layout.gutter, paddingTop: space.md },
});
