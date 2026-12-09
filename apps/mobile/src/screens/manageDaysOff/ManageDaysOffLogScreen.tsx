import { useState } from 'react';
import { useRoute, type RouteProp } from '@react-navigation/native';
import { useInfiniteQuery } from '@tanstack/react-query';

import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import Screen from '../../components/ui/Screen';
import ScreenIntro from '../../components/ui/ScreenIntro';
import { SkeletonList } from '../../components/ui/Skeleton';
import { useLanguage } from '../../i18n';
import { dayOffHiddenReason, dayOffInstant, dayOffWeekRange, retryDayOffRead } from '../../lib/dayOff';
import type { RootStackParamList } from '../../navigation/types';
import { fetchDayOffLog, manageDaysOffKeys } from './api';
import { logText } from './manageDaysOffModel';

/**
 * The day-off log of one week (append-only, CONTRACT §3.1): who picked, assigned, removed or kept which day,
 * mode, quota and settings changes; «после закрытия недели» marks changes in a frozen week. 50 per page.
 */
export default function ManageDaysOffLogScreen() {
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageDaysOffLog'>>();
    const { t } = useLanguage();
    const [refreshing, setRefreshing] = useState(false);
    const weekStart = params.weekStart ?? null;

    const log = useInfiniteQuery({
        queryKey: manageDaysOffKeys.log(params.bizId, weekStart),
        queryFn: ({ pageParam }) => fetchDayOffLog(params.bizId, weekStart, pageParam),
        initialPageParam: null as number | null,
        getNextPageParam: (page) => page.nextBefore ?? undefined,
        retry: retryDayOffRead,
    });

    const refresh = async () => {
        setRefreshing(true);
        try {
            await log.refetch();
        } finally {
            setRefreshing(false);
        }
    };

    const intro = weekStart ? <ScreenIntro>{dayOffWeekRange(weekStart, t)}</ScreenIntro> : null;

    if (log.isLoading) {
        return (
            <Screen testID="manage-days-off-log-loading">
                <SkeletonList rows={6} avatar={false} />
            </Screen>
        );
    }

    if (log.error && !log.data) {
        return (
            <Screen refreshing={refreshing} onRefresh={refresh}>
                {intro}
                {dayOffHiddenReason(log.error) === 'unavailable' ? (
                    <EmptyState icon="calendar-outline" title={t('manageDaysOff.unavailableTitle')} message={t('manageDaysOff.unavailableMessage')} />
                ) : (
                    <ErrorState title={t('manageDaysOff.log.loadError')} onRetry={() => void log.refetch()} />
                )}
            </Screen>
        );
    }

    const items = log.data?.pages.flatMap((page) => page.items) ?? [];
    const tz = params.tz ?? null;

    return (
        <Screen refreshing={refreshing} onRefresh={refresh} testID="manage-days-off-log">
            {intro}
            {items.length === 0 ? (
                <EmptyState icon="list-outline" title={t('manageDaysOff.log.empty')} />
            ) : (
                <ListGroup>
                    {items.map((item) => {
                        const at = dayOffInstant(item.at, tz, t);
                        return (
                            <ListRow
                                key={item.id}
                                icon={item.actorIsManager ? 'person-circle-outline' : 'hand-left-outline'}
                                iconTone={item.frozen ? 'warning' : 'accent'}
                                title={logText(item, t)}
                                subtitle={`${at.date} • ${at.time}`}
                                numberOfLines={3}
                                trailing={item.forced ? <Badge label={t('manageDaysOff.overRuleBadge')} tone="neutral" /> : undefined}
                                testID={`days-off-log-${item.id}`}
                            />
                        );
                    })}
                </ListGroup>
            )}
            {log.hasNextPage ? (
                <Button
                    title={t('manageDaysOff.log.more')}
                    variant="outline"
                    onPress={() => void log.fetchNextPage()}
                    loading={log.isFetchingNextPage}
                    fullWidth
                    testID="days-off-log-more"
                />
            ) : null}
        </Screen>
    );
}
