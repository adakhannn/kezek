import { StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';

import { colors } from '../constants/colors';
import { MIN_TOUCH_TARGET } from '../constants/accessibility';
import { useConfirm } from '../contexts/ConfirmContext';
import { useBooking } from '../contexts/BookingContext';
import { useLanguage } from '../i18n';
import { RootStackParamList } from '../navigation/types';
import { leaveBookingFlow } from '../screens/booking/bookingFlowNavigation';
import MotionPressable from './ui/MotionPressable';

/** Something the client chose and would lose: services, a master, a time, or a branch among several. */
export function hasBookingChoices(data: {
    branches: unknown[];
    branchId: string;
    serviceIds: string[];
    staffId: string;
    selectedSlot: unknown;
}): boolean {
    return data.serviceIds.length > 0
        || !!data.staffId
        || !!data.selectedSlot
        || (data.branches.length > 1 && !!data.branchId);
}

/**
 * The «×» of the booking flow (client design §4.4): leaves the flow for where it started (the salon
 * page, Home …). Nothing is booked yet, so the dialog says «Выйти из записи?» — and only when
 * something was chosen.
 */
export default function BookingCancelButton() {
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { bookingData, reset } = useBooking();
    const { confirm } = useConfirm();
    const { t } = useLanguage();

    const handleLeave = async () => {
        if (hasBookingChoices(bookingData)) {
            const leave = await confirm({
                title: t('booking.exit.title'),
                message: t('booking.exit.message'),
                confirmLabel: t('booking.exit.leave'),
                cancelLabel: t('booking.exit.stay'),
            });
            if (!leave) return;
        }
        reset();
        navigation.dispatch(leaveBookingFlow());
    };

    return (
        <MotionPressable
            style={styles.button}
            onPress={handleLeave}
            accessibilityRole="button"
            accessibilityLabel={t('booking.exit.label')}
            accessibilityHint={t('booking.exit.hint')}
            testID="booking-exit"
        >
            <Ionicons name="close" size={24} color={colors.text.primary} />
        </MotionPressable>
    );
}

const styles = StyleSheet.create({
    button: {
        minWidth: MIN_TOUCH_TARGET,
        minHeight: MIN_TOUCH_TARGET,
        marginRight: 8,
        borderRadius: colors.layout.radiusSm,
        alignItems: 'center',
        justifyContent: 'center',
    },
});
