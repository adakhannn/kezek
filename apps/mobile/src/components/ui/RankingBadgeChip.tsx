import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import type { RankingBadge } from '@shared-client/rankings';

import { colors } from '../../constants/colors';
import { radii, space } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { rankingBadgeText } from '../../lib/ratingText';

/**
 * The master's ranking badge, as the website's RankingBadgeChip: «🏆 Топ-3 барберов Оша · ноябрь 2026».
 * Nothing without a badge (no place in the last 12 months, or the read failed).
 */
export default function RankingBadgeChip({ badge }: { badge: RankingBadge | null | undefined }) {
    const { t } = useLanguage();
    if (!badge) return null;
    const text = rankingBadgeText(t, badge);
    return (
        <View style={styles.chip} accessible accessibilityLabel={text} testID="ranking-badge">
            <Ionicons name="trophy" size={12} color={colors.tone.accent.fg} accessible={false} importantForAccessibility="no" />
            <Text style={styles.text} numberOfLines={2}>{text}</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    chip: {
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.xs,
        paddingHorizontal: space.sm,
        paddingVertical: 3,
        borderRadius: radii.pill,
        backgroundColor: colors.tone.accent.bg,
        maxWidth: '100%',
    },
    text: { flexShrink: 1, fontSize: 11, lineHeight: 15, fontWeight: '600', color: colors.tone.accent.fg },
});
