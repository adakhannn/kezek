import { useEffect } from 'react';
import { StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
    cancelAnimation,
    useAnimatedStyle,
    useSharedValue,
    withRepeat,
    withSequence,
    withTiming,
} from 'react-native-reanimated';

import { colors } from '../../constants/colors';
import { motion } from '../../constants/motion';
import { radii, space } from '../../constants/theme';
import { useLanguage } from '../../i18n';

const HALF_PULSE_MS = motion.skeleton.period / 2;

/**
 * One pulsing placeholder block on `raised`: opacity 0.6 <-> 1 over 1.2 s. The pulse is opacity
 * only, so it stays with reduced motion (direction C §3.9).
 */
export function SkeletonBlock({ width = '100%', height = 14, radius = radii.sm, style }: {
    width?: DimensionValue;
    height?: number;
    radius?: number;
    style?: StyleProp<ViewStyle>;
}) {
    const opacity = useSharedValue<number>(motion.skeleton.minOpacity);
    useEffect(() => {
        opacity.value = withRepeat(
            withSequence(
                withTiming(1, { duration: HALF_PULSE_MS }),
                withTiming(motion.skeleton.minOpacity, { duration: HALF_PULSE_MS }),
            ),
            -1,
        );
        return () => cancelAnimation(opacity);
    }, [opacity]);
    const pulse = useAnimatedStyle(() => ({ opacity: opacity.value }));
    return (
        <Animated.View
            style={[{ width, height, borderRadius: radius, backgroundColor: colors.fill.skeleton }, pulse, style]}
        />
    );
}

/** Placeholder of a list while it loads: `rows` lines with an avatar and two text lines. */
export function SkeletonList({ rows = 4, avatar = true, testID }: { rows?: number; avatar?: boolean; testID?: string }) {
    const { t } = useLanguage();
    return (
        <View style={styles.group} accessibilityRole="progressbar" accessibilityLabel={t('common.loading')} testID={testID}>
            {Array.from({ length: rows }, (_, index) => (
                <View key={index} style={styles.row}>
                    {avatar ? <SkeletonBlock width={40} height={40} radius={20} /> : null}
                    <View style={styles.lines}>
                        <SkeletonBlock width="62%" height={14} />
                        <SkeletonBlock width="38%" height={12} />
                    </View>
                </View>
            ))}
        </View>
    );
}

/** Placeholder of a card (a summary block or a form section). */
export function SkeletonCard({ lines = 3, testID }: { lines?: number; testID?: string }) {
    const { t } = useLanguage();
    return (
        <View style={[styles.group, styles.card]} accessibilityRole="progressbar" accessibilityLabel={t('common.loading')} testID={testID}>
            <SkeletonBlock width="45%" height={16} />
            {Array.from({ length: lines }, (_, index) => (
                <SkeletonBlock key={index} width={index === lines - 1 ? '70%' : '100%'} height={12} />
            ))}
        </View>
    );
}

const styles = StyleSheet.create({
    group: { backgroundColor: colors.surface.card, borderRadius: radii.card, paddingHorizontal: space.lg },
    card: { paddingVertical: space.lg, gap: space.md },
    row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md },
    lines: { flex: 1, gap: space.sm },
});
