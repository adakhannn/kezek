import { StyleSheet, View } from 'react-native';
import { canCancel, canConfirm, canMarkAttendance } from '@core-domain/booking';

import Button from '../../../components/ui/Button';
import { colors } from '../../../constants/colors';
import { space } from '../../../constants/theme';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useLanguage, type MobileI18nKey } from '../../../i18n';
import type { ManagerBookingAction } from '../../dashboard/types';
import type { BookingStatus } from './bookingsQuery';

/** The question asked before each action (the website's QuickActions confirmations). */
export const MANAGER_ACTION_CONFIRM: Record<ManagerBookingAction, { title: MobileI18nKey; message: MobileI18nKey }> = {
    confirm: { title: 'ops.bookings.actions.confirmTitle', message: 'ops.bookings.actions.confirmMessage' },
    cancel: { title: 'ops.bookings.actions.cancelTitle', message: 'ops.bookings.actions.cancelMessage' },
    attended: { title: 'ops.bookings.actions.attendedTitle', message: 'ops.bookings.actions.attendedMessage' },
    no_show: { title: 'ops.bookings.actions.noShowTitle', message: 'ops.bookings.actions.noShowMessage' },
};

/** The actions the website's QuickActions offers for a booking (the domain rules), each confirmed first. */
/** The button word of each action. */
export const MANAGER_ACTION_LABEL: Record<ManagerBookingAction, MobileI18nKey> = {
    confirm: 'ops.bookings.actions.confirm',
    cancel: 'ops.bookings.actions.cancel',
    attended: 'ops.bookings.actions.attended',
    no_show: 'ops.bookings.actions.noShow',
};

/** The toast after each action. */
export const MANAGER_ACTION_DONE: Record<ManagerBookingAction, MobileI18nKey> = {
    confirm: 'ops.bookings.actions.confirmed',
    cancel: 'ops.bookings.actions.cancelled',
    attended: 'ops.bookings.actions.attendedDone',
    no_show: 'ops.bookings.actions.noShowDone',
};

export function bookingRowActions(status: BookingStatus, startAt: string, now: Date): ManagerBookingAction[] {
    const actions: ManagerBookingAction[] = [];
    if (canConfirm(status)) actions.push('confirm');
    if (canMarkAttendance(status, { bookingStartAt: startAt, now })) actions.push('attended', 'no_show');
    if (canCancel(status)) actions.push('cancel');
    return actions;
}

export default function BookingRowActions({
    bookingId,
    status,
    startAt,
    now,
    pending,
    onAction,
}: {
    bookingId: string;
    status: BookingStatus;
    startAt: string;
    now: Date;
    pending: boolean;
    onAction: (bookingId: string, action: ManagerBookingAction) => void;
}) {
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const actions = bookingRowActions(status, startAt, now);
    if (actions.length === 0) return null;

    const label = MANAGER_ACTION_LABEL;

    const run = async (action: ManagerBookingAction) => {
        const accepted = await confirm({
            title: t(MANAGER_ACTION_CONFIRM[action].title),
            message: t(MANAGER_ACTION_CONFIRM[action].message),
            confirmLabel: t(label[action]),
            cancelLabel: t('ops.bookings.actions.back'),
            variant: action === 'cancel' || action === 'no_show' ? 'danger' : undefined,
        });
        if (accepted) onAction(bookingId, action);
    };

    // MotionPressable styles its inner view, so the equal width lives on a wrapping cell.
    const button = (action: ManagerBookingAction) => (
        <View key={action} style={styles.cell}>
        <Button
            title={t(label[action])}
            onPress={() => void run(action)}
            size="sm"
            variant={action === 'confirm' || action === 'attended' ? 'secondary' : 'outline'}
            fullWidth
            textStyle={action === 'cancel' ? styles.danger : undefined}
            loading={pending}
            disabled={pending}
            accessibilityLabel={`${t(label[action])} #${bookingId.slice(0, 8)}`}
        />
        </View>
    );
    // One row of equal buttons (two rows on a narrow phone); the destructive cancel comes last.
    return <View style={styles.bar}>{actions.map(button)}</View>;
}

const styles = StyleSheet.create({
    bar: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: space.sm,
        paddingTop: space.sm,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.border.subtle,
    },
    // Equal widths; below ~88dp a button moves to the next line instead of squeezing its label.
    cell: { flexGrow: 1, flexBasis: 0, minWidth: 88 },
    danger: { color: colors.tone.danger.fg },
});
