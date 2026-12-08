import { useEffect, useRef } from 'react';
import { useNavigation, useRoute, type RouteProp as NavigationRouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { useBooking } from '../../contexts/BookingContext';
import EmptyState from '../../components/ui/EmptyState';
import { ListGroup } from '../../components/ui/ListRow';
import RatingBadge, { reviewRatingA11yLabel } from '../../components/ui/RatingBadge';
import { useLanguage } from '../../i18n';
import { RootStackParamList } from '../../navigation/types';
import { trackMobileEvent } from '../../lib/analytics';
import { shortAddress } from '../../utils/address';
import WalkInQueueEntry from '../queue/WalkInQueueEntry';
import BookingLoadError from './BookingLoadError';
import { BookingOptionRow, BookingStepScreen, BookingStepSkeleton } from './BookingStepLayout';
import { useBookingStep1Business } from './useBookingStep1Business';
import { openRebookSteps } from './bookingFlowNavigation';
import { useAutoAdvance } from './useAutoAdvance';
import type { BookingInitialData } from '../bookingFlow/useBookingScreenData';

type RouteParams = {
    slug: string;
    /** A branch chosen before the flow (the map card, a ?branch= link): selected once it is loaded. */
    branch?: string;
    /** A master chosen before the flow («Лучшие мастера», a ?staff= link): kept while they do the chosen services. */
    staff?: string;
    /**
     * «Записаться снова» (rebook '1', docs/REBOOK.md): the visit's services; one id or several (?service=…&service=…).
     * Without rebook: the services to start with (a service row on the salon page), preselected on «Услуга».
     */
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

/**
 * «Филиал» (client design §4.4): the salon's branches; a tap selects one and moves on to «Услуга».
 * A salon with one branch never shows this step: the flow opens on «Услуга».
 */
export default function BookingStep1Branch({ initialData }: BookingStep1BranchProps) {
    const navigation = useNavigation<NavigationProp>();
    const route = useRoute<BookingStep1RouteProp>();
    const { slug, branch: presetBranch, staff: presetStaff, service: presetService, rebook } = route.params || {};
    const presetServices = presetServiceIds(presetService);
    const serviceKey = presetServices.join(',');
    const isRebook = rebook === '1';
    const { bookingData, hydrateInitialData, setBranchId, setServiceId, toggleServiceId, setStaffId, applyRebookPreset } = useBooking();
    const presetApplied = useRef<string | null>(null);
    const advance = useAutoAdvance();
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

    // Once per set of route params, after the salon is loaded:
    // - «Записаться снова» (docs/REBOOK.md): branch, services and master at once, then the time step (the
    //   nearest free day is looked up there) or, without a master, the master step with a notice;
    // - a branch, services and a master chosen before the flow (salon page, map, «Лучшие мастера»): the
    //   master is set after the branch (choosing a branch clears the master), as the website's ?staff=;
    // - one branch, or a preset branch: straight on to «Услуга». One branch replaces this step, so Back
    //   from «Услуга» leaves the flow; a preset branch stays under it, to choose another.
    useEffect(() => {
        if (bookingData.business?.slug !== slug || bookingData.branches.length === 0) return;
        const presetKey = `${presetBranch ?? ''}|${presetStaff ?? ''}|${serviceKey}|${isRebook ? '1' : ''}`;
        if (presetApplied.current === presetKey) return;
        presetApplied.current = presetKey;
        const branchOk = !!presetBranch && bookingData.branches.some((branch) => branch.id === presetBranch);
        if (branchOk && isRebook && serviceKey) {
            applyRebookPreset({ branchId: presetBranch!, serviceIds: serviceKey.split(','), staffId: presetStaff ?? '' });
            navigation.dispatch(openRebookSteps(presetStaff ? 'time' : 'staff'));
            return;
        }
        const single = bookingData.branches.length === 1;
        if (branchOk && bookingData.branchId !== presetBranch) setBranchId(presetBranch!);
        if ((branchOk || single) && serviceKey && !isRebook) {
            const [first, ...rest] = serviceKey.split(',');
            setServiceId(first);
            rest.forEach(toggleServiceId);
        }
        if (presetStaff) setStaffId(presetStaff);
        if (single) navigation.replace('BookingStep2Service');
        else if (branchOk) navigation.navigate('BookingStep2Service');
    }, [presetBranch, presetStaff, serviceKey, isRebook, slug, bookingData.business?.slug, bookingData.branches, bookingData.branchId, setBranchId, setServiceId, toggleServiceId, setStaffId, applyRebookPreset, navigation]);

    const handleSelectBranch = (branchId: string) => {
        // The same branch again keeps the services already chosen.
        if (bookingData.branchId !== branchId) setBranchId(branchId);
        if (bookingData.business?.id) {
            trackMobileEvent({
                eventType: 'booking_flow_step',
                bizId: bookingData.business.id,
                branchId,
                metadata: { step: 'branch' },
            });
        }
        advance(() => navigation.navigate('BookingStep2Service'));
    };

    if (isLoading) {
        return (
            <BookingStepScreen step="branch">
                <BookingStepSkeleton label={t('common.loading')} rows={3} />
            </BookingStepScreen>
        );
    }

    if (!businessData && hasError) {
        return (
            <BookingStepScreen step="branch">
                <BookingLoadError title={t('booking.error.loadBusiness')} onRetry={retry} retrying={isRetrying} />
            </BookingStepScreen>
        );
    }

    if (!businessData) {
        return (
            <BookingStepScreen step="branch">
                <EmptyState
                    icon="business-outline"
                    title={t('booking.error.businessNotFound')}
                    message={t('booking.step1.notFoundMessage')}
                />
            </BookingStepScreen>
        );
    }

    if (businessData.branches.length === 0) {
        return (
            <BookingStepScreen step="branch">
                <EmptyState
                    icon="location-outline"
                    title={t('booking.step1.emptyTitle')}
                    message={t('booking.step1.emptyMessage')}
                    compact
                />
            </BookingStepScreen>
        );
    }

    return (
        <BookingStepScreen step="branch">
            <ListGroup>
                {businessData.branches.map((branch) => {
                    const address = shortAddress(branch.address);
                    return (
                        <BookingOptionRow
                            key={branch.id}
                            title={branch.name}
                            subtitle={address}
                            selected={bookingData.branchId === branch.id}
                            onPress={() => handleSelectBranch(branch.id)}
                            footer={<RatingBadge review_avg={branch.review_avg} review_count={branch.review_count} size="small" hideWhenNew />}
                            accessibilityLabel={[branch.name, branch.address?.trim(), reviewRatingA11yLabel(t, branch)].filter(Boolean).join(', ')}
                            testID={`booking-branch-${branch.id}`}
                        />
                    );
                })}
            </ListGroup>

            {/* The salon's live queue, when it takes clients now (docs/WALK_IN_QUEUE.md §11). */}
            <WalkInQueueEntry
                bizId={businessData.business.id}
                onJoin={(branchId) => navigation.navigate('QueueJoin', { slug: businessData.business.slug ?? slug, branchId })}
                testID="booking-walk-in-queue"
            />
        </BookingStepScreen>
    );
}
