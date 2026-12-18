import { StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { conflictServiceNames, readScheduleConflicts, type ScheduleConflicts } from '@shared-client/scheduleConflicts';
import { resolveBusinessTimeZone } from '@shared-client/timezone';
import { formatInTimeZone } from 'date-fns-tz';

import Button from '../../components/ui/Button';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';

/** The client bookings of a refused schedule change (an API error of any of its commands); none for other errors. */
export function scheduleConflictsOf(error: unknown): ScheduleConflicts {
    const failure = error as { status?: unknown; details?: unknown } | null;
    return readScheduleConflicts(failure?.details);
}

type Props = {
    bizId: string;
    conflicts: ScheduleConflicts;
    /** Used only when the answer does not name the zone of the business. */
    timezone?: string | null;
    withStaff?: boolean;
    /** The second way, «Закрыть и решить позже»: only where days are being closed. */
    onCloseLater?: () => void;
    busy?: boolean;
};

/**
 * The bookings that stopped a schedule change, under the server's refusal: date and time, the client, the
 * service; a tap opens the booking with the move (the website's ConflictList). A long list shows the first bookings and
 * the full count. `withStaff`: the change concerns several masters, so each row names its own. «Закрыть и решить позже»
 * stands above the list, so a phone shows it without scrolling past twenty bookings (schedule step 6).
 */
export default function ScheduleConflictList(props: Props) {
    return props.conflicts.total ? <Conflicts {...props} /> : null;
}

function Conflicts({ bizId, conflicts: { bookings, total }, timezone, withStaff = false, onCloseLater, busy = false }: Props) {
    const { t, locale } = useLanguage();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    return (
        <View style={styles.root} testID="schedule-conflicts">
            {onCloseLater ? (
                <>
                    <Button title={t('manageStaff.scheduleForm.closeLater')} onPress={onCloseLater} disabled={busy} loading={busy} variant="outline" fullWidth testID="schedule-close-later" />
                    <Text style={styles.more}>{t('manageStaff.scheduleForm.closeLaterHint')}</Text>
                </>
            ) : null}
            {bookings.length > 0 ? (
                <Text style={styles.more}>{t('manageStaff.scheduleForm.conflictMove')}</Text>
            ) : null}
            {bookings.length > 0 ? (
                <ListGroup>
                    {bookings.map((booking) => {
                        const tz = resolveBusinessTimeZone(booking.timezone ?? timezone);
                        const who = booking.client_name ?? t(booking.services.length ? 'manageStaff.scheduleForm.conflictClient' : 'manageStaff.scheduleForm.booking');
                        return (
                            <ListRow
                                key={booking.id}
                                title={`${formatInTimeZone(new Date(booking.start_at), tz, 'dd.MM.yyyy HH:mm')} · ${who}`}
                                subtitle={[conflictServiceNames(booking, locale), withStaff ? booking.staff_name : null].filter(Boolean).join(' · ') || undefined}
                                numberOfLines={2}
                                onPress={() => navigation.navigate('ManageBookingDetails', { bizId, tz, bookingId: booking.id, move: true })}
                                accessibilityHint={t('manageStaff.scheduleForm.conflictOpen')}
                                testID={`schedule-conflict-${booking.id}`}
                            />
                        );
                    })}
                </ListGroup>
            ) : null}
            {total > bookings.length ? (
                <Text style={styles.more}>
                    {t(bookings.length ? 'manageStaff.scheduleForm.conflictMore' : 'manageStaff.scheduleForm.conflictTotal', { shown: bookings.length, total })}
                </Text>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    root: { gap: space.sm },
    more: { ...typeScale.callout, color: colors.text.secondary },
});
