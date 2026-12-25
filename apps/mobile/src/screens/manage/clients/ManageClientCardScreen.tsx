import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';

import ClientContactActions from '../../../components/ClientContactActions';
import Avatar from '../../../components/ui/Avatar';
import { StatusPill } from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import EmptyState from '../../../components/ui/EmptyState';
import ListRow, { KeyValueRow, ListGroup } from '../../../components/ui/ListRow';
import OfflineBanner from '../../../components/ui/OfflineBanner';
import Screen from '../../../components/ui/Screen';
import Section from '../../../components/ui/Section';
import { SkeletonCard, SkeletonList } from '../../../components/ui/Skeleton';
import StatTile, { StatGrid } from '../../../components/ui/StatTile';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useToast } from '../../../contexts/ToastContext';
import { useNetworkStatus } from '../../../hooks/useNetworkStatus';
import { useLanguage, type Translate } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import { BookingStatusPill } from '../../staff/bookingStatusPill';
import { ensureCurrentBusiness } from '../currentBusiness';
import { formatMoney } from '../opsKit/money';
import { LoadError } from '../opsKit/ui';
import SellPackageModal from '../visitPackages/SellPackageModal';
import { fetchDashboardBranches } from '../visitPackages/visitPackagesData';
import { DeleteGuestDataSection, MergedCardsSection, MergeSuggestionsSection } from './ClientMergeSections';
import ClientNotesSection from './ClientNotesSection';
import {
    clientDate,
    clientDisplayName,
    clientCardRef,
    clientKeyForRef,
    clientsFailure,
    fetchClientCard,
    packageUntil,
    ratingStars,
    visitWhen,
    type CardBooking,
    type ClientCard,
} from './clientsData';

/**
 * One visit: when, branch and master, amount (or «—», «пакет»), rating, what was done. A master gets no
 * amount of another master's visit (null): the line is left out, not shown as «—».
 */
function visitLines(visit: CardBooking, t: Translate, timeZone: string | null | undefined, withMoney: boolean, hideMissingAmount = false): string[] {
    const amount = visit.amount === null ? (hideMissingAmount ? null : '—') : formatMoney(visit.amount, t);
    const money = [amount, visit.paidByPackage ? t('clientCard.visit.package') : null].filter(Boolean).join(' · ');
    return [
        visitWhen(visit.startAt, t, timeZone),
        [visit.branchName, visit.staffName].filter(Boolean).join(' · ') || null,
        withMoney && money ? money : null,
        visit.rating !== null ? t('clientCard.visit.rating', { stars: ratingStars(visit.rating) }) : null,
        visit.shiftNote ? t('clientCard.visit.note', { note: visit.shiftNote }) : null,
    ].filter((line): line is string => !!line);
}

function VisitRow({ visit, timeZone, withMoney, hideMissingAmount }: { visit: CardBooking; timeZone: string | null | undefined; withMoney: boolean; hideMissingAmount?: boolean }) {
    const { t } = useLanguage();
    const lines = visitLines(visit, t, timeZone, withMoney, hideMissingAmount);
    return (
        <ListRow
            title={visit.services.join(', ') || t('cabinet.ui.serviceFallback')}
            subtitle={lines.join('\n')}
            subtitleNumberOfLines={lines.length + 2}
            numberOfLines={2}
            trailing={<BookingStatusPill status={visit.status} />}
            testID={`client-visit-${visit.bookingId}`}
        />
    );
}

/**
 * One client of the business (client card step 1, read-only; the website's card on /dashboard/clients):
 * the header with contacts, the summary, active packages, upcoming bookings and the visit history with
 * «Показать ещё». The key comes from an in-memory reference, so a guest's phone is never a route param.
 */
export default function ManageClientCardScreen() {
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageClientCard'>>();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'ManageClientCard'>>();
    const { t } = useLanguage();
    const { showToast } = useToast();
    const { isOffline } = useNetworkStatus();
    const [refreshing, setRefreshing] = useState(false);
    const [selling, setSelling] = useState(false);
    const key = clientKeyForRef(params.clientRef);
    const branches = useQuery({ queryKey: ['manage-branches-list', params.bizId], queryFn: fetchDashboardBranches, enabled: selling });

    const query = useInfiniteQuery({
        queryKey: ['manage-client-card', params.bizId, key],
        queryFn: ({ pageParam }) => fetchClientCard(params.bizId, pageParam.key ?? (key as string), pageParam.offset),
        initialPageParam: { offset: 0, key: null as string | null },
        getNextPageParam: (last: ClientCard, all: ClientCard[]) => {
            const loaded = all.reduce((sum, page) => sum + page.history.length, 0);
            // The server's key is canonical (a guest phone of an account comes back as a:<user>): page with it.
            return last.history.length > 0 && loaded < last.historyTotal ? { offset: loaded, key: all[0]?.client.key || null } : undefined;
        },
        enabled: !!key,
    });

    if (!key) {
        return (
            <Screen>
                <EmptyState icon="person-outline" title={t('clientCard.notFound')} message={t('clientCard.notFoundHint')} />
            </Screen>
        );
    }
    if (query.isLoading) {
        return (
            <Screen testID="client-card-loading">
                <SkeletonCard lines={3} />
                <SkeletonCard lines={2} />
                <SkeletonList rows={3} avatar={false} />
            </Screen>
        );
    }
    const pages = query.data?.pages ?? [];
    const card = pages[0];
    if (!card) {
        const failure = clientsFailure(query.error);
        if (failure === 'forbidden') {
            return <Screen><EmptyState icon="lock-closed-outline" title={t('clientCard.forbidden')} message={t('clientCard.forbiddenHint')} /></Screen>;
        }
        if (failure === 'notFound') {
            return <Screen><EmptyState icon="person-outline" title={t('clientCard.notFound')} message={t('clientCard.notFoundHint')} /></Screen>;
        }
        return <LoadError screen title={t('clientCard.loadError')} onRetry={() => void query.refetch()} />;
    }

    const tz = card.timezone ?? params.tz;
    // A visit booked between two pages shifts the offsets: a row may come twice, keep the first.
    const seen = new Set<string>();
    const history = pages.flatMap((page) => page.history).filter((visit) => !seen.has(visit.bookingId) && !!seen.add(visit.bookingId));
    const name = clientDisplayName(card.client.name, t);
    const { summary, viewer } = card;
    const isStaff = viewer.role === 'staff';
    // The date of a note's visit: the visits the card has loaded.
    const visitStarts = new Map<string, string>([...card.upcoming, ...history].map((visit) => [visit.bookingId, visit.startAt]));
    const stale = isOffline || (!!query.error && !query.isFetchNextPageError);

    const onRefresh = async () => {
        setRefreshing(true);
        try { await query.refetch(); } finally { setRefreshing(false); }
    };
    // The packages on sale are read for the server's current business: the card's business first.
    const openSale = async () => {
        try {
            await ensureCurrentBusiness(params.bizId);
            setSelling(true);
        } catch {
            showToast(t('manager.manage.selectError'), 'error');
        }
    };
    const accountId = card.client.kind === 'account' && card.client.key.startsWith('a:') ? card.client.key.slice(2) : null;
    const canSell = card.packageSale === 'ready' && !!accountId && !isOffline;
    const loadMore = async () => {
        const result = await query.fetchNextPage();
        if (result.isFetchNextPageError) showToast(t('clientCard.history.moreError'), 'error');
    };

    return (
        <Screen refreshing={refreshing} onRefresh={onRefresh} testID="client-card-screen">
            {stale ? (
                <OfflineBanner
                    title={t('clientCard.offline.title')}
                    message={t('clientCard.offline.message', { time: visitWhen(new Date(query.dataUpdatedAt).toISOString(), t, tz) })}
                    onRetry={() => void query.refetch()}
                    compact
                />
            ) : null}

            <Card variant="accent" padding="md" style={styles.hero}>
                <View style={styles.heroTop}>
                    <Avatar name={name} size={48} />
                    <View style={styles.heroText}>
                        <Text style={styles.name} accessibilityRole="header">{name}</Text>
                        <View style={styles.badges}>
                            <StatusPill label={t(card.client.kind === 'guest' ? 'clientCard.guest' : 'clientCard.account')} tone={card.client.kind === 'guest' ? 'neutral' : 'info'} />
                        </View>
                        {card.client.firstVisitAt ? (
                            <Text style={styles.muted}>{t('clientCard.since', { date: clientDate(card.client.firstVisitAt, t, tz) })}</Text>
                        ) : null}
                    </View>
                </View>
                <ClientContactActions phone={card.client.phone} />
                {card.client.email ? (
                    <Text style={styles.muted} selectable accessibilityLabel={`${t('clientCard.email')}: ${card.client.email}`}>{card.client.email}</Text>
                ) : null}
            </Card>

            <Section title={t('clientCard.summary.title')} gap={space.md}>
                <StatGrid testID="client-card-summary">
                    <StatTile label={t('clientCard.summary.lastVisit')} value={clientDate(summary.lastVisitAt, t, tz)} icon="time-outline" />
                    <StatTile label={t('clientCard.summary.visits')} value={String(summary.visits)} icon="checkmark-done-outline" tone="success" />
                    <StatTile label={t('clientCard.summary.noShows')} value={String(summary.noShows)} icon="person-remove-outline" tone={summary.noShows > 0 ? 'warning' : undefined} />
                    <StatTile label={t('clientCard.summary.cancellations')} value={String(summary.cancellations)} icon="close-circle-outline" />
                    {summary.spent !== null ? (
                        <StatTile label={t('clientCard.summary.spent')} value={formatMoney(summary.spent, t)} icon="wallet-outline" testID="client-card-spent" />
                    ) : null}
                </StatGrid>
                {summary.favoriteStaffName || summary.favoriteServiceName ? (
                    <ListGroup>
                        {summary.favoriteStaffName ? <KeyValueRow label={t('clientCard.summary.favoriteStaff')} value={summary.favoriteStaffName} /> : null}
                        {summary.favoriteServiceName ? <KeyValueRow label={t('clientCard.summary.favoriteService')} value={summary.favoriteServiceName} /> : null}
                    </ListGroup>
                ) : null}
            </Section>

            <MergeSuggestionsSection
                bizId={params.bizId}
                card={card}
                timeZone={tz}
                offline={isOffline}
                // After a merge the screen shows the root card (the guest card now resolves to it).
                onMerged={(rootKey) => navigation.setParams({ clientRef: clientCardRef(rootKey) })}
            />

            <MergedCardsSection
                bizId={params.bizId}
                card={card}
                timeZone={tz}
                offline={isOffline}
                // The root card is read again (invalidated); a different root from the server is shown instead.
                onChanged={(rootKey) => {
                    if (rootKey && rootKey !== card.client.key) navigation.setParams({ clientRef: clientCardRef(rootKey) });
                    else return query.refetch();
                }}
            />

            {card.packages.length > 0 || card.packageSale ? (
                <Section
                    title={t('clientCard.packages.title')}
                    actionLabel={canSell ? t('ops.packages.sell.button') : undefined}
                    onAction={canSell ? () => void openSale() : undefined}
                >
                    {card.packages.length === 0 ? (
                        <Text style={styles.muted} testID="client-card-no-packages">
                            {t(card.packageSale === 'account_needed' ? 'clientCard.packages.accountNeeded' : 'clientCard.packages.none')}
                        </Text>
                    ) : (
                        <ListGroup testID="client-card-packages">
                            {card.packages.map((pkg) => (
                                <ListRow
                                    key={pkg.id}
                                    icon="pricetags-outline"
                                    iconTone="accent"
                                    title={pkg.planName || '—'}
                                    subtitle={pkg.validUntil
                                        ? t('clientCard.packages.leftUntil', { remaining: pkg.remaining, total: pkg.total, date: packageUntil(pkg.validUntil, t, tz) })
                                        : t('clientCard.packages.left', { remaining: pkg.remaining, total: pkg.total })}
                                    subtitleNumberOfLines={2}
                                />
                            ))}
                        </ListGroup>
                    )}
                </Section>
            ) : null}
            {accountId && card.packageSale === 'ready' ? (
                <SellPackageModal
                    bizId={params.bizId}
                    visible={selling}
                    clientId={accountId}
                    clientName={name}
                    clientPhone={card.client.phone}
                    clientEmail={card.client.email}
                    branches={branches.data ?? []}
                    onClose={() => setSelling(false)}
                />
            ) : null}

            {card.upcoming.length > 0 ? (
                <Section title={t('clientCard.upcoming.title')}>
                    <ListGroup testID="client-card-upcoming">
                        {card.upcoming.map((visit) => <VisitRow key={visit.bookingId} visit={visit} timeZone={tz} withMoney={false} />)}
                    </ListGroup>
                </Section>
            ) : null}

            {card.notes ? (
                <ClientNotesSection
                    bizId={params.bizId}
                    clientKey={card.client.key || key}
                    notes={card.notes}
                    timeZone={tz}
                    bookingId={params.bookingId ?? null}
                    visitStarts={visitStarts}
                    offline={isOffline}
                    onRefresh={async () => {
                        const result = await query.refetch();
                        if (result.isError) throw result.error;
                        return result.data?.pages[0]?.notes ?? null;
                    }}
                />
            ) : null}

            <Section title={t('clientCard.history.title')} gap={space.md}>
                {history.length === 0 ? (
                    <EmptyState compact icon="calendar-outline" title={t('clientCard.history.empty')} />
                ) : (
                    <ListGroup testID="client-card-history">
                        {history.map((visit) => <VisitRow key={visit.bookingId} visit={visit} timeZone={tz} withMoney hideMissingAmount={isStaff} />)}
                    </ListGroup>
                )}
                {query.hasNextPage ? (
                    <Button
                        title={t('clientCard.history.more')}
                        onPress={() => void loadMore()}
                        variant="outline"
                        loading={query.isFetchingNextPage}
                        fullWidth
                        accessibilityHint={t('clientCard.history.title')}
                        testID="client-card-more"
                    />
                ) : null}
                <Text style={styles.hint} testID="client-card-hint">{t('clientCard.history.hint')}</Text>
            </Section>

            <DeleteGuestDataSection
                bizId={params.bizId}
                card={card}
                offline={isOffline}
                // The guest's data is gone and the card with it: back to where the user came from.
                onDeleted={() => { if (navigation.canGoBack()) navigation.goBack(); }}
            />
        </Screen>
    );
}

const styles = StyleSheet.create({
    hero: { gap: space.sm },
    heroTop: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    heroText: { flex: 1, gap: space.xs },
    name: { ...typeScale.title, color: colors.text.primary },
    badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
    muted: { ...typeScale.caption, color: colors.text.secondary },
    hint: { ...typeScale.caption, color: colors.text.tertiary },
});
