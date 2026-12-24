import { useState } from 'react';
import { View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import ErrorState from '../components/ui/ErrorState';
import { useConfirm } from '../contexts/ConfirmContext';
import Screen from '../components/ui/Screen';
import { SkeletonBlock, SkeletonList } from '../components/ui/Skeleton';
import { useToast } from '../contexts/ToastContext';
import { radii } from '../constants/theme';
import { useLanguage } from '../i18n';
import { RootStackParamList } from '../navigation/types';
import { BookingDetailsSections } from './bookingDetails/BookingDetailsSections';
import { styles as detailStyles } from './bookingDetails/bookingDetailsStyles';
import { RescheduleSheet } from './bookingDetails/RescheduleSheet';
import { useBookingDetailsData } from './bookingDetails/useBookingDetailsData';
import { ReviewSheet } from './cabinet/ReviewSheet';
import { openClientCardOf, useBookingClient } from './manage/clients/bookingClient';
import { pinnedText, usePinnedNotes } from './manage/clients/clientNotes';
import { useBookingSessionUser } from './booking/useBookingSessionUser';
import { openRebook, rebookTargetForVisit, useRebookCandidates } from './rebook/rebookApi';
import { AdministratorDeskRow } from '../components/AdministratorDeskRow';

type BookingDetailsRouteParams = {
    id: string;
};

type BookingDetailsScreenRouteProp = RouteProp<{ params: BookingDetailsRouteParams }, 'params'>;
type BookingDetailsScreenNavigationProp = NativeStackNavigationProp<RootStackParamList>;

export default function BookingDetailsScreen() {
    const route = useRoute<BookingDetailsScreenRouteProp>();
    const navigation = useNavigation<BookingDetailsScreenNavigationProp>();
    const { showToast } = useToast();
    const { confirm } = useConfirm();
    const { t } = useLanguage();
    const bookingId = route.params?.id;
    const [rescheduleOpen, setRescheduleOpen] = useState(false);
    const [reviewOpen, setReviewOpen] = useState(false);
    const {
        booking,
        isLoading,
        failure,
        isRetrying,
        retry,
        offlineSavedAt,
        isStaffView,
        inQueue,
        cancelBooking,
        isCancelling,
        primaryPhone,
        whatsapp,
        canCancel,
        rescheduleBooking,
        isRescheduling,
        canReschedule,
        rescheduleTarget,
        canReview,
        startedNotice,
        benefitRescheduleNotice,
        timelineSteps,
        canShowMap,
        openMap,
        openDirections,
        openCalendar,
        openCall,
        openWhatsApp,
    } = useBookingDetailsData({
        bookingId,
        onRescheduled: () => setRescheduleOpen(false),
        onCancelled: () => {
            navigation.reset({
                index: 0,
                routes: [
                    {
                        name: 'Main',
                        params: {
                            screen: 'Cabinet',
                            params: { screen: 'CabinetMain' },
                        },
                    },
                ],
            });
        },
    });

    // The master's view (client card step 2): the client's «Важно» notes and «Карточка клиента».
    const staffBizId = isStaffView && !offlineSavedAt ? booking?.biz_id ?? null : null;
    const pinned = usePinnedNotes(staffBizId, [booking?.id]);
    const bookingClient = useBookingClient(staffBizId ? booking?.id : null);

    // A completed visit repeats with «Записаться снова» (docs/REBOOK.md): same branch, master and services.
    const { userId } = useBookingSessionUser();
    // The visit's own `rebook` field; the candidates are read only for an older server without it.
    const rebookUsable = booking?.status === 'paid' && !isStaffView && !offlineSavedAt;
    const rebookQuery = useRebookCandidates(rebookUsable && booking?.rebook === undefined ? userId : null);
    const rebookCandidate = booking && rebookUsable ? rebookTargetForVisit(booking, rebookQuery.data) : null;
    // «Повторить запись» of a visit without a rebook preset (cancelled, no-show): the salon page with the
    // visit's branch and services (details `service_ids`) ticked, one tap from «Время» (the salon page
    // drops what is gone).
    const handleRepeat = () => {
        if (rebookCandidate) {
            openRebook(navigation, rebookCandidate);
            return;
        }
        const slug = booking?.business?.slug;
        if (!slug) {
            showToast(t('cabinet.details.repeatError'), 'error');
            return;
        }

        const serviceIds = booking?.service_ids ?? [];
        navigation.navigate('Business', {
            slug,
            ...(booking?.business?.name ? { previewName: booking.business.name } : {}),
            ...(booking?.branch_id ? { branch: booking.branch_id } : {}),
            ...(serviceIds.length > 0 ? { service: serviceIds } : {}),
        });
    };

    const handleCancel = async () => {
        const shouldCancel = await confirm({
            title: t('cabinet.details.cancelTitle'),
            message: t('cabinet.details.cancelMessage'),
            confirmLabel: t('cabinet.details.cancelConfirm'),
            cancelLabel: t('cabinet.details.cancelKeep'),
            variant: 'danger',
        });

        if (!shouldCancel) {
            return;
        }

        cancelBooking();
    };

    if (isLoading) {
        return (
            <Screen testID="booking-details-loading">
                <View style={detailStyles.hero}>
                    <SkeletonBlock width={96} height={24} radius={12} />
                    <SkeletonBlock width="70%" height={32} />
                    <SkeletonBlock width="45%" height={24} />
                    <SkeletonBlock width="80%" height={18} />
                </View>
                <View style={detailStyles.skeletonTiles}>
                    {[0, 1, 2].map((index) => (
                        <View key={index} style={detailStyles.quickCell}>
                            <SkeletonBlock height={64} radius={radii.card} />
                        </View>
                    ))}
                </View>
                <SkeletonList rows={3} avatar={false} />
            </Screen>
        );
    }

    if (!booking) {
        // B4: "not found" only when the server says so; a lost connection or a server error
        // offers a retry instead of telling the client the booking is gone.
        if (failure === 'not_found') {
            return (
                <Screen>
                    <EmptyState
                        icon="search-outline"
                        title={t('cabinet.details.notFound')}
                        message={t('cabinet.details.notFoundMessage')}
                        action={(
                            <Button
                                title={t('cabinet.bookings.title')}
                                onPress={() => navigation.popTo('Main', { screen: 'Cabinet', params: { screen: 'CabinetMain' } })}
                                variant="outline"
                                fullWidth
                            />
                        )}
                    />
                    {/* A branch administrator opens a booking push here: their bookings are on the website (audit U15). */}
                    <AdministratorDeskRow testID="booking-details-administrator-desk" />
                </Screen>
            );
        }
        return (
            <Screen>
                <ErrorState
                    title={t('cabinet.details.loadError.title')}
                    message={isRetrying ? t('cabinet.details.loading') : t('cabinet.details.loadError.message')}
                    retryLabel={t('cabinet.ui.retry')}
                    onRetry={retry}
                    testID="booking-details-error"
                />
            </Screen>
        );
    }

    return (
        <>
            <BookingDetailsSections
                booking={booking}
                timelineSteps={timelineSteps}
                canCancel={canCancel}
                isCancelling={isCancelling}
                primaryPhone={primaryPhone}
                whatsapp={whatsapp}
                onRepeat={handleRepeat}
                repeatLabel={rebookCandidate ? t('cabinet.bookings.card.actions.bookAgain') : undefined}
                onCancel={handleCancel}
                onRefuseMove={() => cancelBooking()}
                canReschedule={canReschedule}
                startedNotice={startedNotice}
                benefitRescheduleNotice={benefitRescheduleNotice}
                onReschedule={() => setRescheduleOpen(true)}
                onCalendar={openCalendar}
                onCall={openCall}
                onWhatsApp={openWhatsApp}
                isStaffView={isStaffView}
                inQueue={inQueue}
                onOpenQueue={inQueue && !offlineSavedAt ? () => navigation.navigate('MyQueue') : undefined}
                offlineSavedAt={offlineSavedAt}
                onRetry={retry}
                canReview={canReview}
                onReview={() => setReviewOpen(true)}
                canShowMap={canShowMap}
                onShowMap={openMap}
                onDirections={openDirections}
                pinnedText={pinnedText(pinned, booking.id)}
                clientCard={staffBizId && bookingClient.data ? {
                    available: !!bookingClient.data.key,
                    onOpen: () => {
                        const client = bookingClient.data;
                        if (client?.key) openClientCardOf(navigation, { bizId: client.bizId, key: client.key }, { bookingId: booking.id, tz: booking.business?.tz ?? null });
                    },
                } : undefined}
                onManage={booking.viewer_role === 'manager' && booking.biz_id
                    ? () => navigation.replace('ManageBookingDetails', {
                          bizId: booking.biz_id as string,
                          tz: booking.business?.tz ?? null,
                          bookingId: booking.id,
                      })
                    : undefined}
            />
            {rescheduleTarget ? (
                <RescheduleSheet
                    visible={rescheduleOpen}
                    serviceIds={booking.service_ids}
                    target={rescheduleTarget}
                    timeZone={booking.business?.tz}
                    isSubmitting={isRescheduling}
                    onClose={() => setRescheduleOpen(false)}
                    onConfirm={rescheduleBooking}
                />
            ) : null}
            {reviewOpen ? (
                <ReviewSheet
                    visible={reviewOpen}
                    bookingId={booking.id}
                    existingReview={booking.review ?? null}
                    onClose={() => setReviewOpen(false)}
                />
            ) : null}
        </>
    );
}
