import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';

import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { fetchQueueAvailability, queueAvailabilityKey, queueBranches } from './clientQueueApi';

/**
 * «Живая очередь» on the salon page and at the branch step of the booking (docs/WALK_IN_QUEUE.md §11): shown
 * only when the salon lets clients queue and a branch has a master on shift (or needs no shift). Hidden while
 * loading and on any error: it is an extra way in, never a broken block. `branchId` narrows it to one branch.
 */
export default function WalkInQueueEntry({ bizId, branchId, onJoin, testID = 'walk-in-queue-entry' }: {
    bizId: string | null | undefined;
    branchId?: string | null;
    /** The branch to queue in when exactly one qualifies, else null (the join screen asks). */
    onJoin: (branchId: string | null) => void;
    testID?: string;
}) {
    const { t } = useLanguage();
    const availability = useQuery({
        queryKey: queueAvailabilityKey(bizId ?? ''),
        queryFn: () => fetchQueueAvailability(bizId!),
        enabled: !!bizId,
        retry: false,
        staleTime: 30_000,
    });
    const branches = availability.isError ? [] : queueBranches(availability.data, branchId);
    if (branches.length === 0) return null;

    return (
        <Card variant="outlined" padding="md" style={styles.card} testID={testID}>
            <View style={styles.top}>
                <View style={styles.icon}>
                    <Ionicons name="people-outline" size={20} color={colors.text.primary} accessible={false} importantForAccessibility="no" />
                </View>
                <View style={styles.text}>
                    <Text style={styles.title} accessibilityRole="header">{t('queue.title')}</Text>
                    <Text style={styles.caption}>{t('queue.client.entry.caption')}</Text>
                </View>
            </View>
            <Button
                title={t('queue.client.join')}
                onPress={() => onJoin(branches.length === 1 ? branches[0].branch_id : null)}
                variant="outline"
                fullWidth
                accessibilityHint={t('queue.client.entry.hint')}
                testID={`${testID}-join`}
            />
        </Card>
    );
}

const styles = StyleSheet.create({
    // Direction C on the salon page: radius 12, no shadow (the outlined Card keeps its hairline).
    card: { gap: space.md, borderRadius: radii.card, shadowOpacity: 0, elevation: 0 },
    top: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
    icon: {
        width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
        backgroundColor: colors.surface.elevated,
    },
    text: { flex: 1, gap: space.xxs },
    title: { ...typeScale.headline, color: colors.text.primary },
    caption: { ...typeScale.caption, color: colors.text.secondary },
});
