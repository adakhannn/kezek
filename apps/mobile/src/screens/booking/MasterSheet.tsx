import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, View } from 'react-native';

import Avatar from '../../components/ui/Avatar';
import ErrorState from '../../components/ui/ErrorState';
import { ListGroup } from '../../components/ui/ListRow';
import RatingBadge, { reviewRatingA11yLabel } from '../../components/ui/RatingBadge';
import Sheet from '../../components/ui/Sheet';
import { SkeletonList } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { useLanguage } from '../../i18n';
import { ANY_STAFF } from './bookingSelection';
import { BookingOptionRow } from './BookingStepLayout';
import type { StaffItem } from './useBookingStep3Staff';

/** The sheet stays this long after a tap, so the ✓ is seen before it closes (direction §3.6). */
export const SHEET_CLOSE_DELAY_MS = 180;

/**
 * «Мастер» (direction C §3.6): «Любой мастер» — «Покажем всё свободное время» — first, then the masters
 * who do every chosen service at the branch (the old master step's rules, useBookingStep3Staff):
 * avatar 40, name, rating; the chosen one has the ink ✓.
 */
export default function MasterSheet({ visible, onClose, staff, loading, failed, onRetry, value, onSelect }: {
    visible: boolean;
    onClose: () => void;
    staff: readonly StaffItem[] | undefined;
    loading: boolean;
    failed: boolean;
    onRetry: () => void;
    value: string;
    onSelect: (staffId: string) => void;
}) {
    const { t } = useLanguage();
    let body;
    if (loading) {
        body = <View accessibilityLabel={t('booking.step3.loading')}><SkeletonList rows={3} avatar /></View>;
    } else if (failed) {
        body = <ErrorState compact title={t('booking.error.loadStaff')} retryLabel={t('booking.retry')} onRetry={onRetry} testID="booking-master-sheet-error" />;
    } else {
        body = (
            <ListGroup>
                <BookingOptionRow
                    title={t('booking.step3.anyMaster')}
                    subtitle={t('booking.step3.anyMasterHint')}
                    leading={(
                        <View style={styles.anyIcon}>
                            <Ionicons name="people-outline" size={20} color={colors.text.primary} />
                        </View>
                    )}
                    selected={value === ANY_STAFF}
                    onPress={() => onSelect(ANY_STAFF)}
                    testID="booking-master-any"
                />
                {(staff ?? []).map((person) => (
                    <BookingOptionRow
                        key={person.id}
                        title={person.full_name}
                        leading={<Avatar name={person.full_name} uri={person.avatar_url} size={40} />}
                        footer={<RatingBadge review_avg={person.review_avg} review_count={person.review_count} size="small" hideWhenNew />}
                        accessibilityLabel={[person.full_name, reviewRatingA11yLabel(t, person)].filter(Boolean).join(', ')}
                        selected={value === person.id}
                        onPress={() => onSelect(person.id)}
                        testID={`booking-master-${person.id}`}
                    />
                ))}
            </ListGroup>
        );
    }
    return (
        <Sheet visible={visible} onClose={onClose} title={t('booking.step.staff')} testID="booking-master-sheet">
            {body}
        </Sheet>
    );
}

const styles = StyleSheet.create({
    anyIcon: {
        width: 40,
        height: 40,
        borderRadius: 20,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.surface.elevated,
    },
});
