import { StyleSheet, Text, View } from 'react-native';
import { moveReason } from '@shared-client/bookingHistory';
import type { BookingMoveDto } from '@shared-client/types';
import { formatVisitWhen } from '@shared-client/visitFormat';

import { colors } from '../constants/colors';
import { space, typeScale } from '../constants/theme';
import { useLanguage } from '../i18n';
import Button from './ui/Button';
import Card from './ui/Card';

/**
 * «Салон перенёс запись» for its client (docs/BOOKING_CANCELLATION.md), as on the website: was and is, why, and one tap to
 * refuse, which is the ordinary cancellation. Agreeing needs nothing.
 */
export default function BookingMovedCard({ move, timezone, refusing, onRefuse }: {
    move: BookingMoveDto; timezone?: string | null; refusing: boolean; onRefuse?: () => void;
}) {
    const { t, locale } = useLanguage();
    const when = (iso: string) => formatVisitWhen(iso, null, locale, timezone);
    const time = move.old_start_at !== move.start_at;
    const asked = move.reason_code === 'client_asked';
    const reason = moveReason(move);
    return (
        <View testID="booking-moved">
            <Card variant="plain" padding="md" style={styles.card}>
                <Text style={styles.title} accessibilityRole="header">{t(asked ? 'bookingMoved.asked' : time ? 'bookingMoved.time' : 'bookingMoved.master')}</Text>
                {time ? <Text style={styles.body}>{when(move.old_start_at)} → {when(move.start_at)}</Text> : null}
                {move.staff_changed && move.new_staff_name ? <Text style={styles.body}>{[move.old_staff_name, move.new_staff_name].filter(Boolean).join(' → ')}</Text> : null}
                {reason ? <Text style={styles.body}>{t('bookingCancelled.reason', { reason: reason.kind === 'text' ? reason.text : t(`cancelReason.${reason.code}`) })}</Text> : null}
                <Text style={styles.hint}>{t(asked ? 'bookingMoved.askedHint' : 'bookingMoved.hint')}</Text>
                {onRefuse ? (
                    <Button title={t('bookingMoved.refuse')} variant="outline" size="lg" fullWidth loading={refusing} disabled={refusing} onPress={onRefuse} testID="booking-moved-refuse" />
                ) : null}
            </Card>
        </View>
    );
}

const styles = StyleSheet.create({
    card: { gap: space.sm },
    title: { ...typeScale.title, color: colors.text.primary },
    body: { ...typeScale.body, color: colors.text.primary },
    hint: { ...typeScale.caption, color: colors.text.secondary },
});
