import React, { useCallback, useMemo } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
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
    HomeScreenHeader,
    NearbySection,
    RecentPlacesSection,
    SearchSection,
    UpcomingBookingsSection,
} from './home/HomeScreenSections';
import { HomeForBusinessCard } from './home/HomeForBusinessCard';
import ActiveQueueCard from './queue/ActiveQueueCard';
import { TopMastersEntry } from './rankings/TopMastersEntry';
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

    const listHeader = useMemo(() => (
        <View style={styles.header}>
            <HomeScreenHeader showOfflineBanner={showOfflineBanner} />

            {user ? (
                <>
                    {/* The active live queue ticket before the visits (docs/WALK_IN_QUEUE.md §11). */}
                    <ActiveQueueCard testID="home-active-queue" />
                    <UpcomingBookingsSection
                        bookings={upcomingBookings}
                        onOpenAll={handleOpenAllBookings}
                        onOpenBooking={handleOpenBookingDetails}
                    />
                </>
            ) : null}

            {/* «Для кого» (docs/AUDIENCE_SPLIT.md): the first-visit card, then the switch. */}
            <AudienceCatalogBar />

            <SearchSection
                search={search}
                onSearchChange={setSearch}
                onClear={clearSearch}
            />

            {user ? (
                <RecentPlacesSection
                    places={recentPlaces}
                    onOpenPlace={handleBusinessPress}
                />
            ) : null}

            <NearbySection
                branches={nearbyBranches}
                status={nearbyStatus}
                error={nearbyError}
                onRequestNearby={requestNearbyBranches}
                onOpenMap={handleOpenMap}
                onOpenBusiness={handleBusinessPress}
            />

            <TopMastersEntry />

            <CategoriesSection
                categories={availableCategories}
                categoryLabels={categoryLabels}
                selectedCategory={selectedCategory}
                onSelectCategory={setSelectedCategory}
            />
        </View>
    ), [
        availableCategories,
        categoryLabels,
        clearSearch,
        handleBusinessPress,
        handleOpenAllBookings,
        handleOpenBookingDetails,
        handleOpenMap,
        nearbyBranches,
        nearbyError,
        nearbyStatus,
        requestNearbyBranches,
        recentPlaces,
        search,
        selectedCategory,
        setSearch,
        setSelectedCategory,
        showOfflineBanner,
        upcomingBookings,
        user,
    ]);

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
            renderItem={({ item }) => (
                <BusinessCard
                    business={item}
                    onOpenBusiness={handleBusinessPress}
                    onBookBusiness={handleBookPress}
                    categoryLabels={categoryLabels}
                />
            )}
            ItemSeparatorComponent={ItemGap}
            ListHeaderComponent={listHeader}
            ListEmptyComponent={listEmpty}
            ListFooterComponent={
                isLoadingMoreBusinesses ? (
                    <View style={styles.listFooter}>
                        <LoadingSpinner message={t('booking.home.loadingMore')} />
                    </View>
                ) : hasMoreBusinesses ? null : (
                    <View style={styles.footerBlock}>
                        <HomeForBusinessCard />
                    </View>
                )
            }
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
                    tintColor={colors.accent.indigo}
                    colors={[colors.accent.indigo]}
                    progressBackgroundColor={colors.surface.card}
                />
            }
        />
    );
}

function ItemGap() {
    return <View style={styles.itemGap} />;
}
