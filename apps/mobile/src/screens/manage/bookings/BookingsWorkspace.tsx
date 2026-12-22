import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import SegmentedTabs from '../../../components/SegmentedTabs';
import ActionBar from '../../../components/ui/ActionBar';
import { colors } from '../../../constants/colors';
import { layout, space } from '../../../constants/theme';
import { useScreenFocused } from '../../../hooks/useScreenFocused';
import { useLanguage } from '../../../i18n';
import { fetchReceptionQueue, QUEUE_POLL_MS, queueVisible } from '../../queue/queueApi';
import ReceptionQueueView, { receptionQueueKey } from '../../queue/ReceptionQueueView';
import BookingsCalendarTab from './BookingsCalendarTab';
import type { BookingOptions } from './bookingsData';
import BookingsListTab from './BookingsListTab';

export type BookingsTab = 'calendar' | 'list' | 'queue';

/**
 * «Записи», as on the website: the day calendar, the list and, when the business turned the live queue on, «Очередь»;
 * «Новая запись» stays at the bottom. The queue board of the chosen branch also says whether the queue is on; while it
 * is off, unread or unreachable the tab is not shown. The board is polled only while its tab is open in front.
 */
export default function BookingsWorkspace({ bizId, timezone, options, staffNotes, initialTab, onCreate }: {
    bizId: string;
    timezone: string;
    options: BookingOptions;
    staffNotes: ReadonlyMap<string, string>;
    initialTab?: BookingsTab;
    onCreate: () => void;
}) {
    const { t } = useLanguage();
    const focused = useScreenFocused();
    const [tab, setTab] = useState<BookingsTab>(initialTab ?? 'calendar');
    const [branchId, setBranchId] = useState(options.branches[0]?.id ?? '');
    const board = useQuery({
        queryKey: receptionQueueKey(branchId),
        queryFn: () => fetchReceptionQueue(branchId),
        enabled: !!branchId,
        placeholderData: keepPreviousData,
        refetchInterval: tab === 'queue' && focused ? QUEUE_POLL_MS : false,
        refetchIntervalInBackground: false,
    });
    // An open queue tab (a push, or a branch without tickets) is never taken away under the reader.
    const showQueue = tab === 'queue' || queueVisible(board.data);

    return (
        <View style={styles.page} testID="manage-bookings-screen">
            {/* The tabs stay on top; each tab scrolls under them with the page gutter. */}
            <View style={styles.tabs}>
                <SegmentedTabs
                    tabs={[
                        { key: 'calendar', label: t('ops.bookings.tabs.calendar') },
                        { key: 'list', label: t('ops.bookings.tabs.list') },
                        ...(showQueue ? [{ key: 'queue' as const, label: t('queue.desk.queue') }] : []),
                    ]}
                    value={tab}
                    onChange={setTab}
                    testID="manage-bookings-tabs"
                />
            </View>
            <View style={styles.content}>
                {tab === 'calendar' ? (
                    <BookingsCalendarTab bizId={bizId} timezone={timezone} options={options} staffNotes={staffNotes} />
                ) : tab === 'list' ? (
                    <BookingsListTab bizId={bizId} timezone={timezone} branches={options.branches} staffNotes={staffNotes} />
                ) : (
                    <ReceptionQueueView
                        bizId={bizId}
                        timezone={timezone}
                        options={options}
                        staffNotes={staffNotes}
                        branchId={branchId}
                        onBranchChange={setBranchId}
                        board={board}
                    />
                )}
            </View>
            {/* On the queue the main action is «Добавить в очередь». */}
            {tab === 'queue' ? null : <ActionBar primary={{ title: t('ops.bookings.new'), onPress: onCreate, testID: 'manage-bookings-new' }} />}
        </View>
    );
}

const styles = StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.surface.page },
    tabs: { paddingHorizontal: layout.gutter, paddingTop: space.md },
    content: { flex: 1 },
});
