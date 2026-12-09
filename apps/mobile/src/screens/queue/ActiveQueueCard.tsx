import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import Badge from '../../components/ui/Badge';
import Card from '../../components/ui/Card';
import MotionPressable from '../../components/ui/MotionPressable';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';
import { formatStaffName } from '../../utils/i18n';
import { isActiveEntry, ticketHeadline, ticketTime } from './clientQueueApi';
import { useMyQueue } from './MyQueueScreen';

/**
 * The client's active live queue ticket as the first card of the home and of «Мои записи», with the «Очередь»
 * label (a label, not a booking status). Nothing without an active ticket, while loading or after a failed read.
 */
export default function ActiveQueueCard({ testID = 'active-queue-card' }: { testID?: string }) {
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { t, locale } = useLanguage();
    const query = useMyQueue({ onlyWhileActive: true });
    const entry = (query.data ?? []).find(isActiveEntry);
    if (!entry) return null;
    const time = ticketTime(entry);
    const headline = ticketHeadline(entry, t);
    const meta = [entry.staff?.name ? formatStaffName(entry.staff.name, locale) : null, entry.business?.name].filter(Boolean).join(' · ');

    return (
        <MotionPressable
            onPress={() => navigation.navigate('MyQueue', { entryId: entry.id })}
            scale="firm"
            accessibilityRole="button"
            accessibilityLabel={[t('queue.desk.queue'), headline, time ? t('queue.client.ticket.eta', { time }) : null, meta].filter(Boolean).join(', ')}
            accessibilityHint={t('queue.client.card.hint')}
            testID={testID}
        >
            <Card variant="plain" padding="md" style={styles.card}>
                <View style={styles.top}>
                    <Badge label={t('queue.desk.queue')} icon="people-outline" tone="neutral" />
                    <Ionicons name="chevron-forward" size={20} color={colors.text.tertiary} accessible={false} importantForAccessibility="no" />
                </View>
                <Text style={styles.headline} accessibilityLiveRegion="polite">{headline}</Text>
                {time ? <Text style={styles.time}>{t('queue.client.ticket.eta', { time })}</Text> : null}
                {meta ? <Text style={styles.meta} numberOfLines={1}>{meta}</Text> : null}
            </Card>
        </MotionPressable>
    );
}

const styles = StyleSheet.create({
    card: { gap: space.xs },
    top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    headline: { ...typeScale.title, color: colors.text.primary, fontVariant: ['tabular-nums'] },
    time: { ...typeScale.callout, color: colors.text.secondary },
    meta: { ...typeScale.caption, color: colors.text.secondary },
});
