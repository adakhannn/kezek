import { useState } from 'react';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import ErrorState from '../components/ui/ErrorState';
import Screen from '../components/ui/Screen';
import { SkeletonBlock, SkeletonCard, SkeletonList } from '../components/ui/Skeleton';
import { useSignOut } from '../hooks/useSignOut';
import { useLanguage } from '../i18n';
import type { CabinetStackParamList, RootStackParamList } from '../navigation/types';
import { CabinetScreenSections } from './cabinet/CabinetScreenSections';
import { ReviewSheet } from './cabinet/ReviewSheet';
import type { Booking } from './cabinet/types';
import { useCabinetScreenData } from './cabinet/useCabinetScreenData';

type CabinetScreenNavigationProp = NativeStackNavigationProp<CabinetStackParamList, 'CabinetMain'>;
type RootNavigationProp = NativeStackNavigationProp<RootStackParamList>;

export default function CabinetScreen() {
    const navigation = useNavigation<CabinetScreenNavigationProp>();
    const rootNavigation = navigation as unknown as RootNavigationProp;
    const { isSigningOut, signOut } = useSignOut();
    const [reviewBooking, setReviewBooking] = useState<Booking | null>(null);
    const { t } = useLanguage();

    const {
        user,
        userLabel,
        accountLoading,
        accountError,
        retryAccount,
        bookings,
        hasBookingsError,
        isLoading,
        refreshing,
        activeTab,
        setActiveTab,
        isOfflineData,
        lastSyncAt,
        upcomingBookings,
        pastBookings,
        onRefresh,
        hasMoreBookings,
        isFetchingMore,
        loadMoreFailed,
        loadMore,
    } = useCabinetScreenData();

    // Right after a sign-in the account read may still be catching up: wait, never "no user".
    if (accountLoading || (isLoading && !bookings)) {
        return (
            <Screen tabBar testID="cabinet-loading">
                {/* The person, the next-visit card and three rows (client design §4.6). */}
                <SkeletonList rows={1} />
                <SkeletonCard lines={3} />
                <SkeletonBlock height={52} radius={10} />
                <SkeletonList rows={3} avatar={false} />
            </Screen>
        );
    }

    if (accountError) {
        return (
            <Screen tabBar>
                <ErrorState onRetry={retryAccount} />
            </Screen>
        );
    }

    if (!user) {
        return (
            <Screen tabBar>
                <EmptyState
                    icon="person-circle-outline"
                    title={t('cabinet.noUser.title')}
                    message={t('cabinet.noUser.message')}
                    action={
                        <Button
                            title={isSigningOut ? t('cabinet.ui.signingOut') : t('cabinet.noUser.signOut')}
                            onPress={() => void signOut()}
                            variant="danger"
                            loading={isSigningOut}
                            fullWidth
                        />
                    }
                />
            </Screen>
        );
    }

    return (
        <>
            <CabinetScreenSections
                userId={user.id}
                userLabel={userLabel || t('cabinet.userFallback')}
                activeTab={activeTab}
                isOfflineData={isOfflineData}
                hasBookingsError={hasBookingsError}
                lastSyncAt={lastSyncAt}
                upcomingBookings={upcomingBookings}
                pastBookings={pastBookings}
                refreshing={refreshing}
                onTabChange={setActiveTab}
                onRefresh={onRefresh}
                onBookingPress={(bookingId) => rootNavigation.navigate('BookingDetails', { id: bookingId })}
                onProfilePress={() => navigation.navigate('Profile')}
                hasMoreBookings={hasMoreBookings}
                isFetchingMore={isFetchingMore}
                loadMoreFailed={loadMoreFailed}
                onLoadMore={loadMore}
                onReview={setReviewBooking}
            />
            {reviewBooking ? (
                <ReviewSheet
                    visible
                    bookingId={reviewBooking.id}
                    existingReview={reviewBooking.review ?? null}
                    onClose={() => setReviewBooking(null)}
                />
            ) : null}
        </>
    );
}
