import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';

import Avatar from '../../../components/ui/Avatar';
import { StatusPill } from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import ChipGroup from '../../../components/ui/ChipGroup';
import EmptyState from '../../../components/ui/EmptyState';
import Input from '../../../components/ui/Input';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import OfflineBanner from '../../../components/ui/OfflineBanner';
import Screen from '../../../components/ui/Screen';
import Section from '../../../components/ui/Section';
import { SkeletonList } from '../../../components/ui/Skeleton';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useNetworkStatus } from '../../../hooks/useNetworkStatus';
import { translatePlural, useLanguage } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import { formatPhone } from '../../../utils/format';
import { SEARCH_DEBOUNCE_MS } from '../bookings/bookingsQuery';
import { formatMoney } from '../opsKit/money';
import { LoadError, ui } from '../opsKit/ui';
import {
    CLIENT_SORT_LABEL,
    CLIENT_SORTS,
    CLIENTS_PAGE_SIZE,
    clientCardRef,
    clientDate,
    clientDisplayName,
    clientsFailure,
    fetchClientsPage,
    visitWhen,
    type ClientSort,
} from './clientsData';
import ClientAddSheet from './ClientAddSheet';
import ClientsImportSheet from './ClientsImportSheet';

const lastPageOf = (total: number) => Math.max(1, Math.ceil(total / CLIENTS_PAGE_SIZE));

/**
 * «Клиенты» of the business (the website's /dashboard/clients, client card step 1): search over the whole
 * history (name, phone from 3 digits, e-mail), sort by last visit / visits / spent, pages; a row opens
 * the client's card; «Добавить клиента» adds one before the first booking, «Загрузить из файла» the owner's list
 * from a CSV. Owner only: 403 to anyone else.
 */
export default function ManageClientsScreen() {
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageClients'>>();
    const { t } = useLanguage();
    const { isOffline } = useNetworkStatus();
    const queryClient = useQueryClient();
    const [searchQuery, setSearchQuery] = useState('');
    const [search, setSearch] = useState('');
    const [sort, setSort] = useState<ClientSort>('lastVisit');
    const [page, setPage] = useState(1);
    const [refreshing, setRefreshing] = useState(false);
    const [importing, setImporting] = useState(false);
    const [adding, setAdding] = useState(false);

    // Typing is debounced; a new search starts on page 1.
    useEffect(() => {
        const next = searchQuery.trim();
        if (next === search) return undefined;
        const timer = setTimeout(() => {
            setSearch(next);
            setPage(1);
        }, next ? SEARCH_DEBOUNCE_MS : 0);
        return () => clearTimeout(timer);
    }, [searchQuery, search]);

    const query = useQuery({
        queryKey: ['manage-clients', params.bizId, search, sort, page],
        queryFn: () => fetchClientsPage({ bizId: params.bizId, search, sort, page }),
        placeholderData: keepPreviousData,
    });
    const data = query.data;

    // The page is past the end (the list shrank): show the last page.
    useEffect(() => {
        if (data && !query.isPlaceholderData && data.items.length === 0 && page > 1) setPage(lastPageOf(data.total));
    }, [data, query.isPlaceholderData, page]);

    const routeParams = { bizId: params.bizId, bizName: params.bizName, tz: params.tz ?? null };
    const openCard = (key: string) => navigation.navigate('ManageClientCard', { ...routeParams, clientRef: clientCardRef(key) });
    const showNew = () => {
        setPage(1);
        void queryClient.invalidateQueries({ queryKey: ['manage-clients', params.bizId] });
    };
    const onRefresh = async () => {
        setRefreshing(true);
        try { await query.refetch(); } finally { setRefreshing(false); }
    };
    const changeSort = (next: ClientSort) => {
        setSort(next);
        setPage(1);
    };

    const failure = query.error && !data ? clientsFailure(query.error) : null;
    const stale = !!data && (isOffline || !!query.error);
    const pages = data ? lastPageOf(data.total) : 1;

    let body;
    if (query.isLoading) {
        body = <SkeletonList rows={6} testID="clients-loading" />;
    } else if (failure === 'forbidden') {
        body = <EmptyState icon="lock-closed-outline" title={t('clientCard.list.forbidden')} message={t('clientCard.list.forbiddenHint')} />;
    } else if (failure) {
        body = <LoadError title={t('clientCard.list.loadError')} onRetry={() => void query.refetch()} />;
    } else if (!data || data.items.length === 0) {
        body = search ? (
            <EmptyState compact icon="search-outline" title={t('clientCard.list.notFound')} message={t('clientCard.list.notFoundHint')} />
        ) : (
            <EmptyState
                icon="people-outline"
                title={t('clientCard.list.empty')}
                message={t('clientCard.list.emptyHint')}
                action={<Button title={t('clientCard.list.emptyAction')} variant="outline" onPress={() => navigation.navigate('ManageBookings', routeParams)} />}
            />
        );
    } else {
        body = (
            <>
                <Text style={ui.muted} testID="clients-total">{t('clientCard.list.total', { count: data.total })}</Text>
                <ListGroup testID="clients-list">
                    {data.items.map((item, index) => {
                        const name = clientDisplayName(item.name, t);
                        const lines = [
                            item.phone ? formatPhone(item.phone) || item.phone : item.email,
                            [
                                item.lastVisitAt
                                    ? t('clientCard.list.lastVisit', { date: clientDate(item.lastVisitAt, t, params.tz) })
                                    : t('clientCard.list.noVisitsYet'),
                                item.visits > 0 ? translatePlural(t, 'clientCard.visits', item.visits).replace(/ /g, '\u00a0') : null,
                            ].filter(Boolean).join(' · '),
                        ].filter((line): line is string => !!line);
                        return (
                            <ListRow
                                key={item.key}
                                leading={<Avatar name={name} size={40} />}
                                title={name}
                                subtitle={lines.join('\n')}
                                // Beside a large sum the number of visits goes to the next line instead of being cut.
                                subtitleNumberOfLines={lines.length + 1}
                                trailing={(
                                    <View style={styles.trailing}>
                                        {item.visits > 0 || item.spent > 0 ? <Text style={styles.spent}>{formatMoney(item.spent, t)}</Text> : null}
                                        {item.kind === 'guest' ? <StatusPill label={t('clientCard.guest')} tone="neutral" /> : null}
                                    </View>
                                )}
                                onPress={() => openCard(item.key)}
                                accessibilityHint={t('clientCard.list.openHint')}
                                testID={`client-row-${index}`}
                            />
                        );
                    })}
                </ListGroup>
                {pages > 1 ? (
                    <View style={styles.pager}>
                        <Button title={t('ops.common.prev')} onPress={() => setPage((value) => Math.max(1, value - 1))} variant="outline" size="sm" disabled={page <= 1 || query.isFetching} testID="clients-prev" />
                        <Text style={ui.muted}>{t('ops.common.pageOf', { page, pages })}</Text>
                        <Button title={t('ops.common.next')} onPress={() => setPage((value) => Math.min(pages, value + 1))} variant="outline" size="sm" disabled={page >= pages || query.isFetching} testID="clients-next" />
                    </View>
                ) : null}
            </>
        );
    }

    return (
        <Screen refreshing={refreshing} onRefresh={onRefresh} testID="manage-clients-screen">
            {stale ? (
                <OfflineBanner
                    title={t('clientCard.offline.title')}
                    message={t('clientCard.offline.message', { time: visitWhen(new Date(query.dataUpdatedAt).toISOString(), t, params.tz) })}
                    onRetry={() => void query.refetch()}
                    compact
                />
            ) : null}
            <Section gap={space.md}>
                {failure ? null : (
                    <Button
                        title={t('clientCard.add.button')}
                        onPress={() => setAdding(true)}
                        leadingIcon={<Ionicons name="add" size={18} color={colors.accent.onFill} />}
                        fullWidth
                        disabled={isOffline}
                        testID="clients-add"
                    />
                )}
                <Input
                    value={searchQuery}
                    onChangeText={setSearchQuery}
                    placeholder={t('clientCard.list.searchPlaceholder')}
                    accessibilityLabel={t('clientCard.list.search')}
                    leadingIcon={<Ionicons name="search" size={18} color={colors.text.secondary} />}
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="search"
                    maxLength={100}
                    containerStyle={styles.search}
                    testID="clients-search"
                />
                <ChipGroup
                    options={CLIENT_SORTS.map((key) => ({ key, label: t(CLIENT_SORT_LABEL[key]) }))}
                    value={sort}
                    onChange={changeSort}
                    accessibilityLabel={t('clientCard.list.sortLabel')}
                    testID="clients-sort"
                />
                {body}
                {data && failure === null ? (
                    <Button title={t('clientCard.import.button')} onPress={() => setImporting(true)} variant="outline" fullWidth disabled={isOffline} testID="clients-import" />
                ) : null}
            </Section>
            <ClientsImportSheet
                visible={importing}
                bizId={params.bizId}
                onClose={() => setImporting(false)}
                onImported={showNew}
            />
            <ClientAddSheet
                visible={adding}
                bizId={params.bizId}
                onClose={() => setAdding(false)}
                onAdded={(key) => { setAdding(false); showNew(); openCard(key); }}
                onOpenCard={(key) => { setAdding(false); openCard(key); }}
            />
        </Screen>
    );
}

const styles = StyleSheet.create({
    search: { marginBottom: 0 },
    trailing: { alignItems: 'flex-end', gap: space.xs },
    spent: { ...typeScale.callout, color: colors.text.primary, fontVariant: ['tabular-nums'] },
    pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
});
