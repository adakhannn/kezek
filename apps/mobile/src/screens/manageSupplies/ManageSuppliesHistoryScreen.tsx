import { StyleSheet, Text } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { SupplyHistoryResponse, SupplyHistoryRound, SupplyItem } from '@shared-client/supplies';

import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import Screen from '../../components/ui/Screen';
import ScreenIntro from '../../components/ui/ScreenIntro';
import Section from '../../components/ui/Section';
import { SkeletonList } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { typeScale } from '../../constants/theme';
import { useLanguage, type Translate } from '../../i18n';
import { plannedDateText, retrySuppliesRead, sortSupplyItems, suppliesUnavailable } from '../../lib/supplies';
import type { RootStackParamList } from '../../navigation/types';
import { formatPrice } from '../../utils/format';
import { formatVisitDate } from '@shared-client/visitFormat';
import { fetchSupplyHistory, fetchSupplyRound, suppliesKeys } from '../supplies/api';
import SupplyItemRow from '../supplies/SupplyItemRow';

/** «Закупка 18 дек.» line of a finished round: when it was done, the amount and the counts. */
export function historyRoundLines(round: SupplyHistoryRound, t: Translate, timeZone: string | null | undefined): { title: string; subtitle: string } {
    const finished = round.finishedAt ? formatVisitDate(round.finishedAt, t.locale, timeZone) : plannedDateText(round.plannedDate, t);
    const parts = [
        t('manageSupplies.historyBought', { count: round.boughtCount }),
        round.carriedCount ? t('manageSupplies.historyCarried', { count: round.carriedCount }) : null,
        round.removedCount ? t('manageSupplies.historyRemoved', { count: round.removedCount }) : null,
        round.totalAmount !== null ? formatPrice(round.totalAmount, t.locale) : null,
    ].filter(Boolean);
    return { title: t('manageSupplies.historyRound', { date: finished }), subtitle: parts.join(' · ') };
}

/** Finished purchases of one branch, newest first, page by page (the website's history tab). */
export function ManageSuppliesHistoryScreen() {
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'ManageSuppliesHistory'>>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageSuppliesHistory'>>();
    const { t } = useLanguage();
    const { bizId, branchId } = params;

    const history = useInfiniteQuery({
        queryKey: suppliesKeys.history(bizId, branchId),
        queryFn: ({ pageParam }) => fetchSupplyHistory(bizId, branchId, pageParam),
        initialPageParam: null as string | null,
        getNextPageParam: (last: SupplyHistoryResponse) => {
            const oldest = last.rounds[last.rounds.length - 1];
            return last.hasMore && oldest?.finishedAt ? oldest.finishedAt : undefined;
        },
        retry: retrySuppliesRead,
    });

    if (history.isLoading) {
        return (
            <Screen testID="supplies-history-loading">
                <SkeletonList rows={5} avatar={false} />
            </Screen>
        );
    }
    if (history.error && !history.data) {
        return (
            <Screen>
                {suppliesUnavailable(history.error) ? (
                    <EmptyState icon="cart-outline" title={t('supplies.unavailableTitle')} message={t('supplies.unavailableMessage')} />
                ) : (
                    <ErrorState title={t('manageSupplies.historyError')} onRetry={() => void history.refetch()} />
                )}
            </Screen>
        );
    }

    const rounds = history.data?.pages.flatMap((page) => page.rounds) ?? [];

    return (
        <Screen refreshing={history.isRefetching && !history.isFetchingNextPage} onRefresh={() => void history.refetch()} testID="supplies-history-screen">
            {params.branchName ? <ScreenIntro>{params.branchName}</ScreenIntro> : null}
            {rounds.length ? (
                <ListGroup testID="supplies-history-list">
                    {rounds.map((round) => {
                        const lines = historyRoundLines(round, t, params.tz);
                        return (
                            <ListRow
                                key={round.id}
                                icon="bag-check-outline"
                                iconTone="success"
                                title={lines.title}
                                subtitle={lines.subtitle}
                                onPress={() => navigation.navigate('ManageSuppliesRound', {
                                    bizId, bizName: params.bizName, tz: params.tz, roundId: round.id, title: lines.title,
                                })}
                                testID={`supplies-history-${round.id}`}
                            />
                        );
                    })}
                </ListGroup>
            ) : (
                <EmptyState
                    icon="time-outline"
                    title={t('manageSupplies.historyEmptyTitle')}
                    message={t('manageSupplies.historyEmptyMessage')}
                    action={<Button title={t('manageSupplies.backToList')} onPress={() => navigation.goBack()} variant="outline" />}
                />
            )}
            {history.hasNextPage ? (
                <Button
                    title={t('manageSupplies.historyMore')}
                    onPress={() => void history.fetchNextPage()}
                    loading={history.isFetchingNextPage}
                    variant="outline"
                    fullWidth
                    testID="supplies-history-more"
                />
            ) : null}
        </Screen>
    );
}

const GROUPS: { status: SupplyItem['status']; key: 'manageSupplies.group.bought' | 'manageSupplies.group.carried' | 'manageSupplies.group.notFound' | 'manageSupplies.group.removed' | 'manageSupplies.group.pending' }[] = [
    { status: 'bought', key: 'manageSupplies.group.bought' },
    { status: 'carried', key: 'manageSupplies.group.carried' },
    { status: 'not_found', key: 'manageSupplies.group.notFound' },
    { status: 'pending', key: 'manageSupplies.group.pending' },
    { status: 'removed', key: 'manageSupplies.group.removed' },
];

/** One finished purchase: its date, amount and note, and what was bought, moved on and removed. */
export function ManageSuppliesRoundScreen() {
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageSuppliesRound'>>();
    const { t } = useLanguage();
    const detail = useQuery({
        queryKey: suppliesKeys.round(params.bizId, params.roundId),
        queryFn: () => fetchSupplyRound(params.bizId, params.roundId),
        retry: retrySuppliesRead,
    });

    if (detail.isLoading) {
        return (
            <Screen testID="supplies-round-loading">
                <SkeletonList rows={5} avatar={false} />
            </Screen>
        );
    }
    if (!detail.data) {
        return (
            <Screen>
                <ErrorState title={t('manageSupplies.roundError')} onRetry={() => void detail.refetch()} />
            </Screen>
        );
    }

    const { round, items } = detail.data;
    const lines = historyRoundLines(round, t, params.tz);
    const sorted = sortSupplyItems(items, 'shopping');

    return (
        <Screen refreshing={detail.isRefetching} onRefresh={() => void detail.refetch()} testID="supplies-round-screen">
            <Text style={styles.title}>{lines.title}</Text>
            <Text style={styles.text}>{lines.subtitle}</Text>
            {round.plannedDate ? <Text style={styles.text}>{t('manageSupplies.wasPlanned', { date: plannedDateText(round.plannedDate, t) })}</Text> : null}
            {round.finishedByName ? <Text style={styles.text}>{t('manageSupplies.finishedBy', { name: round.finishedByName })}</Text> : null}
            {round.note ? <Text style={styles.text}>{round.note}</Text> : null}
            {GROUPS.map((group) => {
                const list = sorted.filter((item) => item.status === group.status);
                if (!list.length) return null;
                return (
                    <Section key={group.status} title={t(group.key)} caption={String(list.length)}>
                        <ListGroup>
                            {list.map((item) => <SupplyItemRow key={item.id} item={item} testID={`supply-history-item-${item.id}`} />)}
                        </ListGroup>
                    </Section>
                );
            })}
            {!items.length ? <EmptyState icon="cart-outline" title={t('supplies.emptyTitle')} compact /> : null}
        </Screen>
    );
}

const styles = StyleSheet.create({
    title: { ...typeScale.title, color: colors.text.primary },
    text: { ...typeScale.callout, color: colors.text.secondary },
});
