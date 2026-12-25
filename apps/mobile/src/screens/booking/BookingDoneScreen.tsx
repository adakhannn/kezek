import { useContext, useEffect } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';

import { StatusPill } from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import Screen from '../../components/ui/Screen';
import SuccessCheck from '../../components/ui/SuccessCheck';
import { colors } from '../../constants/colors';
import { motion } from '../../constants/motion';
import { layout, space, typeScale } from '../../constants/theme';
import { useToast } from '../../contexts/ToastContext';
import { useAuth } from '../../hooks/useAuth';
import { usePushOffer } from '../../hooks/useEnablePush';
import { useLanguage } from '../../i18n';
import { successHaptic } from '../../lib/haptics';
import { bookingCalendarUrl } from '../../lib/webLinks';
import type { RootStackParamList } from '../../navigation/types';
import { shortAddress } from '../../utils/address';
import { getStatusText } from '../../utils/i18n';
import { loadBookingDetails } from '../bookingDetails/bookingDetailsLoad';
import { bookingStatusTone } from '../cabinet/CabinetScreenSections';
import { formatBookingPrice, visitPrice } from './bookingFormat';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

/**
 * «Вы записаны» (direction C §5.5: `display` title, the visit in `time`, salon · master in `caption`
 * ink2): the moment that says the booking exists, between «Записаться»
 * and the booking details. The check with the ribbon ring and one success haptic, the visit in one
 * line, the salon and master, where and for how much, the status the salon gave it (with a line when
 * it still has to confirm), «Включить уведомления» for whoever has none on this phone, then «Открыть запись»,
 * «Добавить в календарь» or «На главную». The flow is gone from the stack under it.
 */
export default function BookingDoneScreen() {
    const navigation = useNavigation<NavigationProp>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'BookingDone'>>();
    const { t, locale } = useLanguage();
    const { showToast } = useToast();
    const reduceMotion = useReducedMotion();
    const insets = useContext(SafeAreaInsetsContext);
    const { user } = useAuth();
    const push = usePushOffer(user?.id);
    // The details screen reads the same query: opening the booking next shows it at once.
    const booking = useQuery({
        queryKey: ['booking', params.id],
        queryFn: () => loadBookingDetails({ bookingId: params.id, userId: null }),
        enabled: !!params.id,
    });
    const status = booking.data?.booking.status ?? null;
    const visitor = booking.data?.booking.visitor_name;
    const address = shortAddress(booking.data?.booking.branch?.address);
    const price = formatBookingPrice(visitPrice(booking.data?.booking), t);
    const addToCalendar = () => {
        Linking.openURL(bookingCalendarUrl(params.id)).catch(() => showToast(t('booking.keep.calendarFailed'), 'error'));
    };

    useEffect(() => {
        successHaptic();
    }, []);

    const titleEnter = reduceMotion
        ? FadeIn.duration(motion.enter.duration)
        : FadeIn.delay(motion.success.titleDelay).duration(motion.enter.duration);

    return (
        <Screen
            testID="booking-done"
            contentStyle={styles.content}
            footer={(
                <View style={[styles.actions, { paddingBottom: space.md + (insets?.bottom ?? 0) }]}>
                    <Button
                        title={t('booking.done.open')}
                        onPress={() => navigation.replace('BookingDetails', { id: params.id })}
                        fullWidth
                        testID="booking-done-open"
                    />
                    <Button
                        title={t('booking.keep.calendar')}
                        onPress={addToCalendar}
                        variant="outline"
                        fullWidth
                        testID="booking-done-calendar"
                    />
                    <Button
                        title={t('booking.done.home')}
                        onPress={() => navigation.reset({ index: 0, routes: [{ name: 'Main', params: { screen: 'Home' } }] })}
                        variant="ghost"
                        fullWidth
                        testID="booking-done-home"
                    />
                </View>
            )}
        >
            <SuccessCheck accessibilityLabel={t('booking.done.check')} testID="booking-done-check" />
            <Animated.View entering={titleEnter} style={styles.text}>
                <Text style={styles.title} accessibilityRole="header">{t('booking.done.title')}</Text>
                {params.when ? <Text style={styles.when} testID="booking-done-when">{params.when}</Text> : null}
                <Text style={styles.meta} testID="booking-done-meta">{[params.salon, params.master].filter(Boolean).join(' · ')}</Text>
                {address ? <Text style={styles.meta} testID="booking-done-address">{address}</Text> : null}
                {price ? <Text style={styles.meta} testID="booking-done-price">{`${t('booking.review.price')}: ${price}`}</Text> : null}
                {visitor ? <Text style={styles.meta} testID="booking-done-visitor">{t('clientChat.draft.for', { name: visitor })}</Text> : null}
                {status ? (
                    <StatusPill
                        label={getStatusText(status, locale)}
                        tone={bookingStatusTone(status)}
                        style={styles.pill}
                        testID="booking-done-status"
                    />
                ) : null}
                {status === 'hold' ? <Text style={styles.note}>{t('booking.done.pending')}</Text> : null}
            </Animated.View>
            {push.offered ? (
                <View style={styles.offer} testID="booking-done-push">
                    <FeedbackBanner
                        variant="info"
                        message={t('booking.done.remind')}
                        compact
                        action={(
                            <Button
                                title={t('push.offer.button')}
                                onPress={() => void push.accept()}
                                size="sm"
                                variant="outline"
                                loading={push.busy}
                                disabled={push.busy}
                                testID="booking-done-push-on"
                            />
                        )}
                    />
                </View>
            ) : null}
        </Screen>
    );
}

const styles = StyleSheet.create({
    content: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingTop: space.xxxl },
    text: { alignItems: 'center', gap: space.sm, maxWidth: '100%' },
    title: { ...typeScale.display, color: colors.text.primary, textAlign: 'center' },
    when: { ...typeScale.time, color: colors.text.primary, textAlign: 'center' },
    meta: { ...typeScale.caption, color: colors.text.secondary, textAlign: 'center' },
    pill: { alignSelf: 'center', marginTop: space.xs },
    note: { ...typeScale.caption, color: colors.text.secondary, textAlign: 'center' },
    offer: { alignSelf: 'stretch', marginTop: space.lg },
    actions: { gap: space.sm, paddingHorizontal: layout.gutter, paddingTop: space.md },
});
