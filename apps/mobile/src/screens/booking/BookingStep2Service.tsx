import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { StyleSheet, Text } from 'react-native';

import { AudienceSalonHint, AudienceSwitch } from '../../components/AudienceControls';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import { ListGroup } from '../../components/ui/ListRow';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useBooking } from '../../contexts/BookingContext';
import { translatePlural, useLanguage } from '../../i18n';
import { trackMobileEvent } from '../../lib/analytics';
import { RootStackParamList } from '../../navigation/types';
import { getServiceName } from '../../utils/i18n';
import WalkInQueueEntry from '../queue/WalkInQueueEntry';
import { formatBookingPrice } from './bookingFormat';
import BookingLoadError from './BookingLoadError';
import { ANY_STAFF, pickSelectedServices, summarizeServices } from './bookingSelection';
import { BookingOptionRow, BookingStepScreen, BookingStepSkeleton, BookingSummary } from './BookingStepLayout';
import { useBookingStep2Services } from './useBookingStep2Services';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

/**
 * «Услуга» (client design §4.4): the branch's services with price and duration; several make one
 * visit with one master (C3). The footer sums them up: «2 услуги · 90 мин · 600 сом».
 */
export default function BookingStep2Service() {
    const navigation = useNavigation<NavigationProp>();
    const { bookingData, setServices, setServiceId, toggleServiceId } = useBooking();
    const { t } = useLanguage();
    const { servicesData, salonSide, showAudienceSwitch, isLoading, hasError, isRetrying, retry } = useBookingStep2Services({
        bookingData,
        setServices,
        setServiceId,
    });
    const selectedServices = pickSelectedServices(servicesData ?? [], bookingData.serviceIds);
    const total = summarizeServices(selectedServices);
    const totalPrice = selectedServices.length > 1
        ? formatBookingPrice(total, t, { compact: true })
        : formatBookingPrice(selectedServices[0], t, { compact: true });
    const goBack = () => navigation.goBack();
    const singleBranch = bookingData.branches.length === 1;

    const handleSelectService = (serviceId: string) => {
        toggleServiceId(serviceId);
        if (bookingData.business?.id) {
            trackMobileEvent({
                eventType: 'booking_flow_step',
                bizId: bookingData.business.id,
                branchId: bookingData.branchId ?? undefined,
                metadata: { step: 'service' },
            });
        }
    };

    // A master chosen before the flow (the salon page) is checked on «Мастер», which moves straight on
    // when they do every chosen service.
    const handleNext = () => {
        if (selectedServices.length === 0) return;
        const chosenMaster = !!bookingData.staffId && bookingData.staffId !== ANY_STAFF;
        navigation.navigate('BookingStep3Staff', chosenMaster ? { skipIfChosen: true } : undefined);
    };

    // With one branch the branch step is skipped: the salon's live queue is offered here instead.
    const queueEntry = singleBranch && bookingData.business?.id ? (
        <WalkInQueueEntry
            bizId={bookingData.business.id}
            branchId={bookingData.branchId}
            onJoin={(branchId) => navigation.navigate('QueueJoin', { slug: bookingData.business?.slug ?? '', branchId })}
            testID="booking-walk-in-queue"
        />
    ) : null;

    if (isLoading) {
        return (
            <BookingStepScreen step="service">
                <BookingStepSkeleton label={t('booking.step2.loading')} rows={5} />
            </BookingStepScreen>
        );
    }

    if (hasError) {
        return (
            <BookingStepScreen step="service">
                <BookingLoadError title={t('booking.error.loadServices')} onRetry={retry} retrying={isRetrying} />
            </BookingStepScreen>
        );
    }

    // «Для кого» (docs/AUDIENCE_SPLIT.md): the switch when the branch has services for one side.
    const audienceSwitch = showAudienceSwitch ? <AudienceSwitch compact testID="booking-audience" /> : null;

    if (salonSide) {
        return (
            <BookingStepScreen step="service">
                {audienceSwitch}
                <AudienceSalonHint side={salonSide} />
            </BookingStepScreen>
        );
    }

    if (!servicesData || servicesData.length === 0) {
        return (
            <BookingStepScreen step="service">
                <EmptyState
                    icon="cut-outline"
                    title={t('booking.step2.emptyTitle')}
                    message={t('booking.step2.emptyMessage')}
                    compact
                    action={singleBranch ? undefined : <Button title={t('booking.nav.back')} onPress={goBack} variant="outline" fullWidth />}
                />
                {queueEntry}
            </BookingStepScreen>
        );
    }

    const summary = selectedServices.length > 0 ? (
        <BookingSummary
            testID="booking-service-summary"
            text={[
                translatePlural(t, 'booking.step2.serviceCount', selectedServices.length),
                total.durationMin > 0 ? t('booking.duration.minutes', { minutes: total.durationMin }) : null,
                totalPrice,
            ].filter(Boolean).join(' · ')}
        />
    ) : null;

    return (
        <BookingStepScreen
            step="service"
            next={{ title: t('booking.nav.next'), onPress: handleNext, disabled: selectedServices.length === 0, testID: 'booking-next' }}
            summary={summary}
        >
            {audienceSwitch}
            {servicesData.length > 1 ? <Text style={styles.hint}>{t('booking.step2.multiHint')}</Text> : null}
            <ListGroup>
                {servicesData.map((service) => (
                    <BookingOptionRow
                        key={service.id}
                        multiple
                        title={getServiceName(service, t.locale)}
                        value={formatBookingPrice(service, t, { compact: true })}
                        valueHint={service.duration_min
                            ? t('booking.duration.minutes', { minutes: service.duration_min })
                            : null}
                        selected={bookingData.serviceIds.includes(service.id)}
                        onPress={() => handleSelectService(service.id)}
                        testID={`booking-service-${service.id}`}
                    />
                ))}
            </ListGroup>
            {queueEntry}
        </BookingStepScreen>
    );
}

const styles = StyleSheet.create({
    hint: { ...typeScale.caption, color: colors.text.secondary, marginBottom: -space.md },
});
