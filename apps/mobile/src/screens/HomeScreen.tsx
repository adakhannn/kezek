import React, { useCallback, useMemo } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { AudienceCatalogBar } from '../components/AudienceControls';
import LoadingSpinner from '../components/ui/LoadingSpinner';
import { colors } from '../constants/colors';
import { useLanguage } from '../i18n';
import { MainTabParamList, RootStackParamList } from '../navigation/types';

import {
    BusinessCard,
    BusinessListSection,
    CategoriesSection,
    DiscoveryEntries,
    HomeScreenHeader,
    RecentPlacesSection,
    SearchSection,
    UpcomingBookingsSection,
} from './home/HomeScreenSections';
import { HomeForBusinessRow } from './home/HomeForBusinessCard';
import ActiveQueueCard from './queue/ActiveQueueCard';
import { styles } from './home/homeScreenStyles';
import { useHomeScreenData } from './home/useHomeScreenData';
import type { HomeBusiness } from './home/types';

type HomeScreenNavigationProp = NativeStackNavigationProp<MainTabParamList, 'Home'>;

type RootNavigation = {
    navigate: (
        screen: keyof RootStackParamList,
        params?: RootStackParamList[keyof RootStackParamList],
    ) => void;
};

export default function HomeScreen() {
    const navigation = useNavigation<HomeScreenNavigationProp>();
    const { t } = useLanguage();
    const {
        user,
        search,
        setSearch,
        selectedCategory,
        setSelectedCategory,
        refreshing,
        businesses,
        upcomingBookings,
        recentPlaces,
        availableCategories,
        categoryLabels,
        isBusinessesLoading,
        businessesError,
        showOfflineBanner,
        onRefresh,
        retryBusinesses,
        loadMoreBusinesses,
        hasMoreBusinesses,
        isLoadingMoreBusinesses,
        clearSearch,
        nearbyBranches,
        nearbyStatus,
        nearbyError,
        requestNearbyBranches,
    } = useHomeScreenData();
    const isFiltered = Boolean(search || selectedCategory);

    const rootNavigation = navigation as unknown as RootNavigation;

    // A card, a recent place or a nearby branch opens the business page (C2); the card's button
    // goes straight to the booking flow. Both work signed out (C1).
    const handleBusinessPress = useCallback((slug: string, previewName?: string) => {
        rootNavigation.navigate('Business', { slug, previewName });
    }, [rootNavigation]);

    const handleBookPress = useCallback((slug: string, previewName?: string) => {
        rootNavigation.navigate('Booking', { slug, previewName });
    }, [rootNavigation]);

    const handleOpenAllBookings = useCallback(() => {
        navigation.navigate('Cabinet', { screen: 'CabinetMain' });
    }, [navigation]);

    const handleOpenBookingDetails = useCallback((bookingId: string) => {
        rootNavigation.navigate('BookingDetails', { id: bookingId });
    }, [rootNavigation]);

    const handleOpenMap = useCallback(() => {
        rootNavigation.navigate('Map');
    }, [rootNavigation]);

    const handleOpenTopMasters = useCallback(() => {
        rootNavigation.navigate('TopMasters');
    }, [rootNavigation]);

    // Client design §4.1: hero, search, audience toggle and category chips, then the salons right away.
    // A signed-in client's live queue ticket, next visits and recent places sit between them.
    const showSalonsTitle = businesses.length > 0 || isBusinessesLoading;
    const listHeader = useMemo(() => (
        <View style={styles.header}>
            <View style={styles.headerBlock}>
                <HomeScreenHeader showOfflineBanner={showOfflineBanner} />

                <View style={styles.filters}>
                    <SearchSection
                        search={search}
                        onSearchChange={setSearch}
                        onClear={clearSearch}
                    />
                    {/* «Для кого» (docs/AUDIENCE_SPLIT.md): the first-visit card, then a compact switch. */}
                    <AudienceCatalogBar compact />
                    <CategoriesSection
                        categories={availableCategories}
                        categoryLabels={categoryLabels}
                        selectedCategory={selectedCategory}
                        onSelectCategory={setSelectedCategory}
                    />
                </View>

                {user ? (
                    <>
                        {/* The active live queue ticket before the visits (docs/WALK_IN_QUEUE.md §11). */}
                        <ActiveQueueCard testID="home-active-queue" />
                        <UpcomingBookingsSection
                            bookings={upcomingBookings}
                            onOpenAll={handleOpenAllBookings}
                            onOpenBooking={handleOpenBookingDetails}
                        />
                        <RecentPlacesSection
                            places={recentPlaces}
                            onOpenPlace={handleBusinessPress}
                        />
                    </>
                ) : null}
            </View>

            {showSalonsTitle ? (
                <Text style={styles.salonsTitle} accessibilityRole="header" testID="home-salons-title">
                    {isFiltered && !hasMoreBusinesses && businesses.length > 0
                        ? t('discovery.home.salonsCount', { count: businesses.length })
                        : t('discovery.home.salonsTitle')}
                </Text>
            ) : null}
        </View>
    ), [
        availableCategories,
        businesses.length,
        categoryLabels,
        clearSearch,
        handleBusinessPress,
        handleOpenAllBookings,
        handleOpenBookingDetails,
        hasMoreBusinesses,
        isFiltered,
        recentPlaces,
        search,
        selectedCategory,
        setSearch,
        setSelectedCategory,
        showOfflineBanner,
        showSalonsTitle,
        t,
        upcomingBookings,
        user,
    ]);

    // After the list: «Рядом со мной», the map and «Лучшие мастера», then the one neutral business row.
    const listFooter = (
        <>
            {isLoadingMoreBusinesses ? (
                <View style={styles.listFooter}>
                    <LoadingSpinner message={t('booking.home.loadingMore')} />
                </View>
            ) : null}
            {hasMoreBusinesses ? null : (
                <View style={styles.footerBlock}>
                    <DiscoveryEntries
                        branches={nearbyBranches}
                        status={nearbyStatus}
                        error={nearbyError}
                        onRequestNearby={requestNearbyBranches}
                        onOpenMap={handleOpenMap}
                        onOpenTopMasters={handleOpenTopMasters}
                        onOpenBusiness={handleBusinessPress}
                    />
                    <HomeForBusinessRow />
                </View>
            )}
        </>
    );

    const listEmpty = (
        <BusinessListSection
            businesses={businesses}
            isLoading={isBusinessesLoading}
            isRefreshing={refreshing}
            error={businessesError}
            search={search}
            selectedCategory={selectedCategory}
            onRetry={retryBusinesses}
            onClearFilters={clearSearch}
            onOpenBusiness={handleBusinessPress}
            onBookBusiness={handleBookPress}
            categoryLabels={categoryLabels}
        />
    );

    return (
        <FlatList<HomeBusiness>
            style={styles.list}
            contentContainerStyle={styles.listContent}
            data={businesses}
            keyExtractor={(business) => business.id}
            renderItem={({ item, index }) => (
                <BusinessCard
                    index={index}
                    business={item}
                    onOpenBusiness={handleBusinessPress}
                    onBookBusiness={handleBookPress}
                    categoryLabels={categoryLabels}
                />
            )}
            ItemSeparatorComponent={ItemGap}
            ListHeaderComponent={listHeader}
            ListEmptyComponent={listEmpty}
            ListFooterComponent={listFooter}
            onEndReached={hasMoreBusinesses ? loadMoreBusinesses : undefined}
            onEndReachedThreshold={0.5}
            initialNumToRender={6}
            maxToRenderPerBatch={6}
            updateCellsBatchingPeriod={50}
            windowSize={5}
            removeClippedSubviews
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            refreshControl={
                <RefreshControl
                    refreshing={refreshing}
                    onRefresh={onRefresh}
                    tintColor={colors.accent.text}
                    colors={[colors.accent.fill]}
                    progressBackgroundColor={colors.surface.card}
                />
            }
        />
    );
}

function ItemGap() {
    return <View style={styles.itemGap} />;
}
