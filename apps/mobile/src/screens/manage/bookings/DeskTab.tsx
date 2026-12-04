import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import SegmentedTabs from '../../../components/SegmentedTabs';
import { layout, space } from '../../../constants/theme';
import { useScreenFocused } from '../../../hooks/useScreenFocused';
import { useLanguage } from '../../../i18n';
import { fetchReceptionQueue, QUEUE_POLL_MS, queueVisible } from '../../queue/queueApi';
import ReceptionQueueView, { receptionQueueKey } from '../../queue/ReceptionQueueView';
import type { BookingOptions } from './bookingsData';
import QuickDeskTab from './QuickDeskTab';

export type DeskView = 'booking' | 'queue';

/**
 * «Ресепшен»: QuickDesk (a booking at the desk) and, when the business turned the live queue on, «Живая
 * очередь» beside it. The queue board of the chosen branch also says whether the queue is on (settings.mode);
 * while it is off, unread or unreachable (an older server) the tab is QuickDesk alone, as before. The board
 * is polled every 15 s only while the queue is shown, the screen is in front and the app is active.
 */
export default function DeskTab({
    bizId,
    timezone,
    options,
    staffNotes,
    initialView,
}: {
    bizId: string;
    timezone: string;
    options: BookingOptions;
    staffNotes: ReadonlyMap<string, string>;
    initialView?: DeskView;
}) {
    const { t } = useLanguage();
    const focused = useScreenFocused();
    const [view, setView] = useState<DeskView>(initialView ?? 'booking');
    const [branchId, setBranchId] = useState(options.branches[0]?.id ?? '');
    const board = useQuery({
        queryKey: receptionQueueKey(branchId),
        queryFn: () => fetchReceptionQueue(branchId),
        enabled: !!branchId,
        placeholderData: keepPreviousData,
        refetchInterval: view === 'queue' && focused ? QUEUE_POLL_MS : false,
        refetchIntervalInBackground: false,
    });
    const queueOn = queueVisible(board.data);

    if (!queueOn && view !== 'queue') {
        return <QuickDeskTab bizId={bizId} timezone={timezone} options={options} staffNotes={staffNotes} />;
    }

    return (
        <View style={styles.page}>
            <View style={styles.tabs}>
                <SegmentedTabs
                    tabs={[
                        { key: 'queue', label: t('queue.desk.queue') },
                        { key: 'booking', label: t('queue.desk.booking') },
                    ]}
                    value={view}
                    onChange={setView}
                    testID="desk-view-tabs"
                />
            </View>
            {view === 'queue' ? (
                <ReceptionQueueView
                    bizId={bizId}
                    timezone={timezone}
                    options={options}
                    staffNotes={staffNotes}
                    branchId={branchId}
                    onBranchChange={setBranchId}
                    board={board}
                />
            ) : (
                <QuickDeskTab bizId={bizId} timezone={timezone} options={options} staffNotes={staffNotes} />
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    page: { flex: 1 },
    tabs: { paddingHorizontal: layout.gutter, paddingTop: space.md },
});
