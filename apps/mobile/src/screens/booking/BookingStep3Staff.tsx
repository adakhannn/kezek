import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { useBooking } from '../../contexts/BookingContext';
import { colors } from '../../constants/colors';
import { space } from '../../constants/theme';
import Avatar from '../../components/ui/Avatar';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import { ListGroup } from '../../components/ui/ListRow';
import RankingBadgeChip from '../../components/ui/RankingBadgeChip';
import RatingBadge, { reviewRatingA11yLabel } from '../../components/ui/RatingBadge';
import { useStaffRankingBadges } from '../../hooks/useStaffRankingBadges';
import { useLanguage } from '../../i18n';
import { rankingBadgeText } from '../../lib/ratingText';
import { RootStackParamList } from '../../navigation/types';
import { trackMobileEvent } from '../../lib/analytics';
import BookingLoadError from './BookingLoadError';
import { ANY_STAFF } from './bookingSelection';
import { BookingOptionRow, BookingStepScreen, BookingStepSkeleton } from './BookingStepLayout';
import { useAutoAdvance } from './useAutoAdvance';
import { useBookingStep3Staff } from './useBookingStep3Staff';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

/**
 * «Мастер» (client design §4.4): «Любой мастер» first, then the masters who do every chosen service.
 * A tap selects and moves on to «Время». A master chosen on the salon page who does the services
 * skips this step (skipIfChosen); one who does not is cleared, and the client chooses here.
 */
export default function BookingStep3Staff() {
    const navigation = useNavigation<NavigationProp>();
    const route = useRoute<RouteProp<RootStackParamList, 'BookingStep3Staff'>>();
    const skipIfChosen = route.params?.skipIfChosen === true;
    const { bookingData, setStaff, setStaffId } = useBooking();
    const { t } = useLanguage();
    const advance = useAutoAdvance();
    const skipped = useRef(false);
    const { staffData, isLoading, hasError, isRetrying, retry } = useBookingStep3Staff({
        bookingData,
        setStaff,
        setStaffId,
    });
    const badges = useStaffRankingBadges(staffData?.map((staff) => staff.id) ?? []);
    const goBack = () => navigation.goBack();
    const chosenOffered = !!staffData && !!bookingData.staffId && bookingData.staffId !== ANY_STAFF
        && staffData.some((person) => person.id === bookingData.staffId);

    useEffect(() => {
        if (!skipIfChosen || skipped.current || !chosenOffered) return;
        skipped.current = true;
        navigation.replace('BookingStep5Time');
    }, [skipIfChosen, chosenOffered, navigation]);

    const handleSelectStaff = (staffId: string) => {
        setStaffId(staffId);
        if (bookingData.business?.id) {
            trackMobileEvent({
                eventType: 'booking_flow_step',
                bizId: bookingData.business.id,
                branchId: bookingData.branchId ?? undefined,
                metadata: { step: 'staff' },
            });
        }
        advance(() => navigation.navigate('BookingStep5Time'));
    };

    if (isLoading) {
        return (
            <BookingStepScreen step="staff">
                <BookingStepSkeleton label={t('booking.step3.loading')} rows={4} avatar />
            </BookingStepScreen>
        );
    }

    if (hasError) {
        return (
            <BookingStepScreen step="staff">
                <BookingLoadError title={t('booking.error.loadStaff')} onRetry={retry} retrying={isRetrying} />
            </BookingStepScreen>
        );
    }

    if (!staffData || staffData.length === 0) {
        return (
            <BookingStepScreen step="staff">
                <EmptyState
                    icon="person-outline"
                    title={t('booking.step3.emptyTitle')}
                    message={t('booking.step3.emptyMessage')}
                    compact
                    action={<Button title={t('booking.nav.back')} onPress={goBack} variant="outline" fullWidth />}
                />
            </BookingStepScreen>
        );
    }

    return (
        <BookingStepScreen step="staff">
            {/* «Записаться снова» whose master no longer takes online bookings (docs/REBOOK.md). */}
            {bookingData.rebook?.staffNotice && !bookingData.staffId ? (
                <View testID="rebook-staff-notice">
                    <FeedbackBanner variant="warning" compact message={t('booking.rebook.staffUnavailable')} />
                </View>
            ) : null}
            <ListGroup>
                {/* "Any master" (C4): the times of every master; the chosen time names the master. */}
                <BookingOptionRow
                    key={ANY_STAFF}
                    title={t('booking.step3.anyMaster')}
                    subtitle={t('booking.step3.anyMasterHint')}
                    leading={(
                        <View style={styles.anyIcon}>
                            <Ionicons name="people-outline" size={20} color={colors.accent.text} />
                        </View>
                    )}
                    selected={bookingData.staffId === ANY_STAFF}
                    onPress={() => handleSelectStaff(ANY_STAFF)}
                    testID="booking-staff-any"
                />
                {staffData.map((staff) => (
                    <BookingOptionRow
                        key={staff.id}
                        title={staff.full_name}
                        leading={<Avatar name={staff.full_name} uri={staff.avatar_url} size={40} />}
                        footer={(
                            <View style={styles.badges}>
                                <RatingBadge review_avg={staff.review_avg} review_count={staff.review_count} size="small" hideWhenNew />
                                <RankingBadgeChip badge={badges[staff.id]} />
                            </View>
                        )}
                        accessibilityLabel={[
                            staff.full_name,
                            reviewRatingA11yLabel(t, staff),
                            badges[staff.id] ? rankingBadgeText(t, badges[staff.id]) : null,
                        ].filter(Boolean).join(', ')}
                        selected={bookingData.staffId === staff.id}
                        onPress={() => handleSelectStaff(staff.id)}
                        testID={`booking-staff-${staff.id}`}
                    />
                ))}
            </ListGroup>
        </BookingStepScreen>
    );
}

const styles = StyleSheet.create({
    badges: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.xs },
    anyIcon: {
        width: 40,
        height: 40,
        borderRadius: 20,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.surface.elevated,
    },
});
