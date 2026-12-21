import React, { useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import LoadingSpinner from '../components/ui/LoadingSpinner';
import { colors } from '../constants/colors';
import { useLanguage } from '../i18n';
import { MainTabParamList, RootStackParamList } from '../navigation/types';

import {
    BookedDayNote,
    DaySwitchSection,
    DiscoveryEntries,
    HomeBookingChat,
    HomeScreenHeader,
    HomeSectionTitle,
    NextVisitRow,
    RecentPlacesSection,
    SalonListState,
    SalonRow,
    SearchDock,
    SearchSheet,
    ServiceTilesSection,
} from './home/HomeScreenSections';
import { FavoritesHomeBlock } from './favorites/FavoritesScreen';
import { BusinessEntryRows } from '../components/BusinessEntryRows';
import ActiveQueueCard from './queue/ActiveQueueCard';
import { styles } from './home/homeScreenStyles';
import { formatShortDay, type SalonRowModel } from './home/homeAvailability';
import { useHomeScreenData } from './home/useHomeScreenData';
import { useRankingsOpen } from './rankings/useRankingsOpen';

type HomeScreenNavigationProp = NativeStackNavigationProp<MainTabParamList, 'Home'>;

type RootNavigation = {
    navigate: (
        screen: keyof RootStackParamList,
        params?: RootStackParamList[keyof RootStackParamList],
    ) => void;
};

/** One line of the home list: a section title, the «всё занято» note, or a salon row. */
type HomeItem =
    | { type: 'title'; key: string; title: string; clearable?: boolean }
    | { type: 'booked'; key: string; canSeeTomorrow: boolean }
    | { type: 'row'; key: string; row: SalonRowModel; index: number; animateStrip: boolean };

/**
 * Home of direction C «Ритм» (docs/design/CLIENT_DESIGN_DIRECTION.md §5.1): the signed-in extras,
 * «Что сделаем?» with the audience, the service tiles, Сегодня / Завтра / Другой день, then the salons
 * split into «Свободно …» (nearest time + strip) and «Позже», the secondary entries, and the search dock
 * above the tab bar. Everything works signed out (C1).
 */
export default function HomeScreen() {
    const navigation = useNavigation<HomeScreenNavigationProp>();
    const { t } = useLanguage();
    const data = useHomeScreenData();
    const {
        user,
        search,
        applySearch,
        clearSearch,
        specialty,
        setSpecialty,
        day,
        setDay,
        today,
        tomorrow,
        sections,
        businesses,
    } = data;
    const [searchOpen, setSearchOpen] = useState(false);
    const rootNavigation = navigation as unknown as RootNavigation;
    // Audit P2: «Лучшие мастера» only once some city has a public top, as the site's home.
    const rankingsOpen = useRankingsOpen();

    const openBusiness = useCallback((slug: string, previewName?: string) => {
        rootNavigation.navigate('Business', { slug, previewName });
    }, [rootNavigation]);

    // A row opens the salon page on the branch of its nearest time, with the tile and the day (§4.4).
    const openRow = useCallback((row: SalonRowModel) => {
        rootNavigation.navigate('Business', {
            slug: row.business.slug,
            previewName: row.business.name,
            ...(row.branchId ? { branch: row.branchId } : {}),
            ...(specialty ? { specialty } : {}),
            day,
        });
    }, [day, rootNavigation, specialty]);

    const openBooking = useCallback((bookingId: string) => {
        rootNavigation.navigate('BookingDetails', { id: bookingId });
    }, [rootNavigation]);

    const items = useMemo<HomeItem[]>(() => {
        if (businesses.length === 0) return [];
        const rows = (list: SalonRowModel[], prefix: string, animateStrip: boolean): HomeItem[] =>
            list.map((row, index) => ({ type: 'row', key: `${prefix}-${row.business.id}`, row, index, animateStrip }));

        if (search) {
            return [
                { type: 'title', key: 'search', title: t('discovery.home.searchResults', { query: search }), clearable: true },
                ...rows(sections.kind === 'plain' ? sections.rows : [...sections.free, ...sections.later], 'search', false),
            ];
        }
        if (sections.kind === 'plain') {
            return [{ type: 'title', key: 'salons', title: t('discovery.home.salonsTitle') }, ...rows(sections.rows, 'salon', false)];
        }
        const freeTitle = day === today
            ? t('discovery.home.section.freeToday')
            : day === tomorrow
                ? t('discovery.home.section.freeTomorrow')
                // Lower case mid-sentence in Russian only, as the website: «Свободно пт, 11 дек.».
                : t('discovery.home.section.freeOn', { date: formatShortDay(day, t.locale, { lower: t.locale === 'ru' }) });
        const list: HomeItem[] = [{ type: 'title', key: 'free', title: freeTitle }];
        if (sections.free.length === 0) list.push({ type: 'booked', key: 'booked', canSeeTomorrow: day === today });
        list.push(...rows(sections.free, 'free', true));
        if (sections.later.length > 0) {
            list.push({ type: 'title', key: 'later', title: t('discovery.home.section.later') });
            list.push(...rows(sections.later, 'later', false));
        }
        return list;
    }, [businesses.length, day, search, sections, t, today, tomorrow]);

    const renderItem = useCallback(({ item }: { item: HomeItem }) => {
        if (item.type === 'title') {
            return (
                <View style={styles.sectionTitle}>
                    <HomeSectionTitle
                        title={item.title}
                        onClear={item.clearable ? clearSearch : undefined}
                        clearLabel={t('booking.home.clearSearch')}
                        testID={`home-section-${item.key}`}
                    />
                </View>
            );
        }
        if (item.type === 'booked') {
            return <BookedDayNote onSeeTomorrow={item.canSeeTomorrow ? () => setDay(tomorrow) : undefined} />;
        }
        return (
            <View style={styles.rowWrap}>
                <SalonRow
                    row={item.row}
                    index={item.index}
                    animateStrip={item.animateStrip}
                    branchAddress={item.row.branchId ? data.branchAddresses[item.row.branchId] : null}
                    onOpen={openRow}
                />
            </View>
        );
    }, [clearSearch, data.branchAddresses, openRow, setDay, t, tomorrow]);

    const listHeader = (
        <View style={styles.header}>
            {user ? (
                <View style={styles.extras}>
                    {/* The active live queue ticket first (docs/WALK_IN_QUEUE.md §11), then the next visit. */}
                    <ActiveQueueCard testID="home-active-queue" />
                    <NextVisitRow booking={data.nextVisit} onOpenBooking={openBooking} />
                    {/* «Избранное» (favorites CONTRACT §5A): only with at least one saved branch. */}
                    <FavoritesHomeBlock />
                </View>
            ) : null}
            <HomeScreenHeader showOfflineBanner={data.showOfflineBanner} />
            <ServiceTilesSection
                tiles={data.specialtyTiles}
                loading={data.specialtiesLoading}
                value={specialty}
                onChange={setSpecialty}
            />
            <DaySwitchSection day={day} today={today} onChange={setDay} />
            {search ? null : (
                <HomeBookingChat
                    onOpenPlace={(place, text) => rootNavigation.navigate('Business', { slug: place.slug, previewName: place.name, ask: text })}
                />
            )}
        </View>
    );

    const listFooter = (
        <>
            {data.isLoadingMoreBusinesses ? (
                <View style={styles.listFooter}>
                    <LoadingSpinner message={t('booking.home.loadingMore')} />
                </View>
            ) : null}
            {data.hasMoreBusinesses ? null : (
                <View style={styles.footerBlock}>
                    <DiscoveryEntries
                        branches={data.nearbyBranches}
                        status={data.nearbyStatus}
                        error={data.nearbyError}
                        onRequestNearby={data.requestNearbyBranches}
                        onOpenTopMasters={rankingsOpen ? () => rootNavigation.navigate('TopMasters') : undefined}
                        onOpenBusiness={openBusiness}
                    />
                    {user ? <RecentPlacesSection places={data.recentPlaces} onOpenPlace={openBusiness} /> : null}
                    <BusinessEntryRows testID="home-for-business" />
                </View>
            )}
        </>
    );

    const listEmpty = (
        <View style={styles.emptyWrap}>
            <SalonListState
                isLoading={data.isBusinessesLoading && !data.refreshing}
                error={data.businessesError}
                search={search}
                specialty={specialty}
                onRetry={() => void data.retryBusinesses()}
                onClearSearch={clearSearch}
                onClearSpecialty={() => setSpecialty(null)}
            />
        </View>
    );

    return (
        <View style={styles.screen}>
            <FlatList<HomeItem>
                style={styles.list}
                contentContainerStyle={styles.listContent}
                data={items}
                keyExtractor={(item) => item.key}
                renderItem={renderItem}
                ListHeaderComponent={listHeader}
                ListEmptyComponent={listEmpty}
                ListFooterComponent={listFooter}
                onEndReached={data.hasMoreBusinesses ? data.loadMoreBusinesses : undefined}
                onEndReachedThreshold={0.5}
                initialNumToRender={8}
                maxToRenderPerBatch={8}
                updateCellsBatchingPeriod={50}
                windowSize={5}
                removeClippedSubviews
                keyboardShouldPersistTaps="handled"
                refreshControl={
                    <RefreshControl
                        refreshing={data.refreshing}
                        onRefresh={data.onRefresh}
                        tintColor={colors.accent.text}
                        colors={[colors.accent.fill]}
                        progressBackgroundColor={colors.surface.card}
                    />
                }
                testID="home-list"
            />
            <SearchDock query={search} onOpenSearch={() => setSearchOpen(true)} onOpenMap={() => rootNavigation.navigate('Map')} />
            <SearchSheet
                visible={searchOpen}
                initialQuery={search}
                recent={data.recentSearches}
                tiles={data.specialtyTiles}
                specialty={specialty}
                onClose={() => setSearchOpen(false)}
                onApply={(query) => {
                    applySearch(query);
                    setSearchOpen(false);
                }}
                onPickSpecialty={(slug) => {
                    setSpecialty(slug);
                    setSearchOpen(false);
                }}
                onOpenSalon={(row) => {
                    setSearchOpen(false);
                    openBusiness(row.business.slug, row.business.name);
                }}
            />
        </View>
    );
}
