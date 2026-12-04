import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp as NavigationRouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { useBooking } from '../../contexts/BookingContext';
import Badge from '../../components/ui/Badge';
import EmptyState from '../../components/ui/EmptyState';
import { ListGroup } from '../../components/ui/ListRow';
import RatingBadge, { reviewRatingA11yLabel } from '../../components/ui/RatingBadge';
import Section from '../../components/ui/Section';
import { space } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { RootStackParamList } from '../../navigation/types';
import { trackMobileEvent } from '../../lib/analytics';
import { getPromotionTitle } from '../../utils/i18n';
import WalkInQueueEntry from '../queue/WalkInQueueEntry';
import BookingLoadError from './BookingLoadError';
import { BookingContextLine, BookingOptionRow, BookingStepScreen, BookingStepSkeleton } from './BookingStepLayout';
import { useBookingStep1Business } from './useBookingStep1Business';
import { openRebookSteps } from './bookingFlowNavigation';
import type { BookingInitialData } from '../bookingFlow/useBookingScreenData';

type RouteParams = {
    slug: string;
    /** A branch chosen before the flow (the map card, a ?branch= link): selected once it is loaded. */
    branch?: string;
    /** A master chosen before the flow («Лучшие мастера», a ?staff= link): kept while they do the chosen services. */
    staff?: string;
    /** «Записаться снова» (rebook '1', docs/REBOOK.md): the visit's services; one id or several (?service=…&service=…). */
    service?: string | string[];
    rebook?: string;
};

/** The service ids of a route preset: one, several (a repeated ?service=), or none. */
export function presetServiceIds(service: string | string[] | undefined): string[] {
    const list = Array.isArray(service) ? service : service ? [service] : [];
    return [...new Set(list.filter((id) => typeof id === 'string' && id.length > 0))];
}

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;
type BookingStep1RouteProp = NavigationRouteProp<{ params: RouteParams }, 'params'>;

type BookingStep1BranchProps = {
    initialData?: BookingInitialData;
};

export default function BookingStep1Branch({ initialData }: BookingStep1BranchProps) {
    const navigation = useNavigation<NavigationProp>();
    const route = useRoute<BookingStep1RouteProp>();
    const { slug, branch: presetBranch, staff: presetStaff, service: presetService, rebook } = route.params || {};
    const rebookServices = rebook === '1' && presetBranch ? presetServiceIds(presetService) : [];
    const rebookKey = rebookServices.join(',');
    const { bookingData, hydrateInitialData, setBranchId, setStaffId, applyRebookPreset } = useBooking();
    const presetApplied = useRef<string | null>(null);
    const { t } = useLanguage();
    const preparedData = initialData?.business.slug === slug ? initialData : undefined;
    const {
        businessData: fallbackData,
        isLoading,
        hasError,
        isRetrying,
        retry,
    } = useBookingStep1Business({
        slug: preparedData ? undefined : slug,
        hydrateInitialData,
    });
    const businessData = preparedData ?? fallbackData;

    // Once per preset: a later tap on another branch is the client's choice and stays.
    // The master is set after the branch (choosing a branch clears the master), as the website's ?staff=.
    // «Записаться снова» (docs/REBOOK.md): branch, services and master at once, then the time step (the
    // nearest free day is looked up there) or, without a master, the master step with a notice.
    useEffect(() => {
        const presetKey = `${presetBranch ?? ''}|${presetStaff ?? ''}|${rebookKey}`;
        if ((!presetBranch && !presetStaff) || presetApplied.current === presetKey) return;
        if (bookingData.business?.slug !== slug) return;
        if (presetBranch && !bookingData.branches.some((branch) => branch.id === presetBranch)) return;
        presetApplied.current = presetKey;
        if (presetBranch && rebookKey) {
            applyRebookPreset({ branchId: presetBranch, serviceIds: rebookKey.split(','), staffId: presetStaff ?? '' });
            navigation.dispatch(openRebookSteps(presetStaff ? 'time' : 'staff'));
            return;
        }
        if (presetBranch && bookingData.branchId !== presetBranch) setBranchId(presetBranch);
        if (presetStaff) setStaffId(presetStaff);
    }, [presetBranch, presetStaff, rebookKey, slug, bookingData.business?.slug, bookingData.branches, bookingData.branchId, setBranchId, setStaffId, applyRebookPreset, navigation]);

    const handleSelectBranch = (branchId: string) => {
        setBranchId(branchId);
        if (bookingData.business?.id) {
            trackMobileEvent({
                eventType: 'booking_flow_step',
                bizId: bookingData.business.id,
                branchId,
                metadata: { step: 'branch' },
            });
        }
    };

    const handleNext = () => {
        if (bookingData.branchId) {
            navigation.navigate('BookingStep2Service');
        }
    };

    if (isLoading) {
        return (
            <BookingStepScreen step={1}>
                <BookingStepSkeleton label={t('common.loading')} rows={3} />
            </BookingStepScreen>
        );
    }

    if (!businessData && hasError) {
        return (
            <BookingStepScreen step={1}>
                <BookingLoadError title={t('booking.error.loadBusiness')} onRetry={retry} retrying={isRetrying} />
            </BookingStepScreen>
        );
    }

    if (!businessData) {
        return (
            <BookingStepScreen step={1}>
                <EmptyState
                    icon="business-outline"
                    title={t('booking.error.businessNotFound')}
                    message={t('booking.step1.notFoundMessage')}
                />
            </BookingStepScreen>
        );
    }

    const branchPromotions = (bookingData.promotions ?? []).filter((promo) => promo.branch_id === bookingData.branchId);
    const hasBranches = businessData.branches.length > 0;

    return (
        <BookingStepScreen
            step={1}
            next={hasBranches ? {
                title: t('booking.nav.next'),
                onPress: handleNext,
                disabled: !bookingData.branchId,
            } : undefined}
        >
            <BookingContextLine name={businessData.business.name} />

            {hasBranches ? (
                <Section title={t('booking.progress.branch')}>
                    <ListGroup>
                        {businessData.branches.map((branch) => (
                            <BookingOptionRow
                                key={branch.id}
                                title={branch.name}
                                subtitle={branch.address?.trim() || null}
                                selected={bookingData.branchId === branch.id}
                                onPress={() => handleSelectBranch(branch.id)}
                                footer={<RatingBadge review_avg={branch.review_avg} review_count={branch.review_count} size="small" />}
                                accessibilityLabel={[branch.name, branch.address?.trim(), reviewRatingA11yLabel(t, branch)].filter(Boolean).join(', ')}
                                testID={`booking-branch-${branch.id}`}
                            />
                        ))}
                    </ListGroup>
                </Section>
            ) : (
                <EmptyState
                    icon="location-outline"
                    title={t('booking.step1.emptyTitle')}
                    message={t('booking.step1.emptyMessage')}
                    compact
                />
            )}

            {/* The live queue of the chosen branch, when it takes clients now (docs/WALK_IN_QUEUE.md §11). */}
            {bookingData.branchId ? (
                <WalkInQueueEntry
                    bizId={businessData.business.id}
                    branchId={bookingData.branchId}
                    onJoin={(branchId) => navigation.navigate('QueueJoin', { slug: businessData.business.slug ?? slug, branchId })}
                    testID="booking-walk-in-queue"
                />
            ) : null}

            {branchPromotions.length > 0 ? (
                <Section title={t('booking.step1.promotions')}>
                    <View style={styles.badges}>
                        {branchPromotions.map((promo) => (
                            <Badge
                                key={promo.id}
                                size="md"
                                tone="success"
                                icon="gift-outline"
                                label={getPromotionTitle(promo, t.locale) || t('booking.step1.promotionFallback')}
                            />
                        ))}
                    </View>
                </Section>
            ) : null}
        </BookingStepScreen>
    );
}

const styles = StyleSheet.create({
    badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
