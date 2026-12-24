import { StyleSheet, Text, View } from 'react-native';

import Button from '../../components/ui/Button';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { queueBranches } from './clientQueueApi';
import { useQueueAvailability } from './useQueueAvailability';

/** «Время», today: the branch also takes people without a booking now, and for somebody nearby that may be sooner than the first free time. */
export default function QueueHint({ bizId, branchId, onJoin }: { bizId: string; branchId: string; onJoin: () => void }) {
    const { t } = useLanguage();
    const open = queueBranches(useQueueAvailability(bizId), branchId).length > 0;
    if (!open) return null;
    return (
        <View style={styles.hint} testID="booking-queue-hint">
            <Text style={styles.text}>{t('queue.client.hint.today')}</Text>
            <Button title={t('queue.client.join')} onPress={onJoin} variant="outline" size="sm" testID="booking-queue-hint-join" />
        </View>
    );
}

const styles = StyleSheet.create({
    hint: { alignItems: 'flex-start', gap: space.sm },
    text: { ...typeScale.callout, color: colors.text.secondary },
});
