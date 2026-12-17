import { StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { CancelReason } from '@core-domain/booking';
import { conflictServiceNames, type BookingToDecide } from '@shared-client/scheduleConflicts';
import { resolveBusinessTimeZone } from '@shared-client/timezone';
import { formatVisitWhen } from '@shared-client/visitFormat';

import { colors } from '../constants/colors';
import { radii, space, typeScale } from '../constants/theme';
import { useToast } from '../contexts/ToastContext';
import { useLanguage } from '../i18n';
import { getErrorMessage } from '../lib/errors';
import type { RootStackParamList } from '../navigation/types';
import { cancelTeamBooking, refreshAfterCancelRequest } from './bookingCancelRequests';
import { useBookingsToDecide } from './bookingsToDecide';
import { useCancelReason } from './CancelReasonSheet';
import Button from './ui/Button';
import ListRow from './ui/ListRow';

type Props = {
    bizId: string;
    timezone?: string | null;
    /** The list of one master (the schedule screen); without it, the whole business. */
    staffId?: string;
};

/**
 * «Нужно решить»: clients booked on days their master does not work, left there by «Закрыть и решить позже». Red, at the
 * top of the screens a manager opens first, as on the website; nothing is drawn when there is nothing to decide. A row opens the
 * booking; the buttons move it or cancel it with a reason.
 */
export default function BookingsToDecideSection(props: Props) {
    const { bookings, total } = useBookingsToDecide(props.bizId, props.staffId);
    return total > 0 ? <List {...props} bookings={bookings} total={total} /> : null;
}

function List({ bizId, timezone, staffId, bookings, total }: Props & { bookings: BookingToDecide[]; total: number }) {
    const { t, locale } = useLanguage();
    const { showToast } = useToast();
    const { askReason, sheet } = useCancelReason();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const queryClient = useQueryClient();
    const cancel = useMutation({
        mutationFn: ({ bookingId, reason }: { bookingId: string; reason: CancelReason }) => cancelTeamBooking(bookingId, reason),
        onError: (error) => showToast(getErrorMessage(error, t('cancelRequest.error'), t), 'error'),
        // After a refusal too: somebody else may have settled it meanwhile.
        onSettled: (_data, _error, { bookingId }) => refreshAfterCancelRequest(queryClient, bookingId),
    });
    const askCancel = async (bookingId: string) => {
        const reason = await askReason();
        if (reason) cancel.mutate({ bookingId, reason });
    };

    return (
        <View style={styles.root} testID="bookings-to-decide">
            <Text style={styles.title} accessibilityRole="header">{`${t('toDecide.title')} (${total})`}</Text>
            <Text style={styles.hint}>{t('toDecide.hint')}</Text>
            {bookings.map((booking) => {
                const tz = resolveBusinessTimeZone(booking.timezone ?? timezone);
                const when = formatVisitWhen(booking.start_at, booking.end_at, locale, tz);
                const open = (move?: true) => navigation.navigate('ManageBookingDetails', { bizId, tz, bookingId: booking.id, ...(move ? { move } : {}) });
                return (
                    <View key={booking.id} style={styles.card}>
                        <ListRow
                            title={when}
                            numberOfLines={2}
                            subtitle={[
                                booking.client_name ?? t('toDecide.client'), conflictServiceNames(booking, locale), staffId ? null : booking.staff_name,
                                booking.queue ? t('toDecide.queue') : null,
                            ].filter(Boolean).join(' · ')}
                            subtitleNumberOfLines={4}
                            onPress={() => open()}
                            testID={`to-decide-${booking.id}`}
                        />
                        {booking.queue ? null : (
                            <View style={styles.actions}>
                                {booking.can_move ? (
                                    <Button title={t('toDecide.move')} accessibilityLabel={`${t('toDecide.move')}: ${when}`} size="sm" variant="outline"
                                        disabled={cancel.isPending} onPress={() => open(true)} testID={`to-decide-move-${booking.id}`} />
                                ) : null}
                                <Button title={t('toDecide.cancel')} accessibilityLabel={`${t('toDecide.cancel')}: ${when}`} size="sm" variant="ghost" textStyle={styles.danger}
                                    disabled={cancel.isPending} onPress={() => void askCancel(booking.id)} testID={`to-decide-cancel-${booking.id}`} />
                            </View>
                        )}
                    </View>
                );
            })}
            {total > bookings.length ? <Text style={styles.hint}>{t('toDecide.more', { shown: bookings.length, total })}</Text> : null}
            {sheet}
        </View>
    );
}

const styles = StyleSheet.create({
    root: { gap: space.sm, padding: space.md, borderRadius: radii.lg, backgroundColor: colors.tone.danger.bg },
    title: { ...typeScale.headline, color: colors.tone.danger.fg },
    hint: { ...typeScale.callout, color: colors.text.primary },
    card: { borderRadius: radii.md, backgroundColor: colors.surface.card, overflow: 'hidden' },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingHorizontal: space.md, paddingBottom: space.md },
    danger: { color: colors.tone.danger.fg },
});
