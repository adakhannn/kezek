import { useContext } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn, FadeOut, Keyframe, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { colors } from '../../constants/colors';
import { motion, reEasing } from '../../constants/motion';
import { space, tabular, typeScale } from '../../constants/theme';
import Button from './Button';

/** Off-screen start of the slide-up; the bar is never taller than this. */
const SLIDE_FROM = 160;

function barEntering(reduceMotion: boolean) {
    if (reduceMotion) return FadeIn.duration(motion.sheet.reducedDuration);
    return new Keyframe({
        0: { transform: [{ translateY: SLIDE_FROM }] },
        100: { transform: [{ translateY: 0 }], easing: reEasing.out },
    }).duration(motion.sheet.duration);
}

function barExiting(reduceMotion: boolean) {
    if (reduceMotion) return FadeOut.duration(motion.sheet.reducedDuration);
    return new Keyframe({
        0: { transform: [{ translateY: 0 }] },
        100: { transform: [{ translateY: SLIDE_FROM }], easing: reEasing.out },
    }).duration(motion.sheet.leaveDuration);
}

/**
 * The bottom bar that carries the one action of the salon page and the time step (direction C
 * §3.5, §3.7). Render it only while there is a choice: it slides up on mount and down on unmount
 * (reduced motion: fades). Surface, hairline top, safe-area padding; a region named
 * `accessibilityLabel` whose summary line is a polite live region.
 *
 * - `inline` (salon page): «1 услуга · 600–900 сом» over the names (one line, ellipsis), the ink
 *   button on the right; the text shrinks first, the button never wraps.
 * - `stacked` (time step): the time in `time` type with the price on the right, a caption line,
 *   then the full-width ink button.
 */
export default function SummaryBar({
    layout = 'inline',
    title,
    meta,
    subtitle,
    actionLabel,
    onAction,
    actionDisabled = false,
    loading = false,
    accessibilityLabel,
    style,
    testID,
}: {
    layout?: 'inline' | 'stacked';
    /** inline: «1 услуга · 600–900 сом»; stacked: «9 дек. • 14:00–15:00». */
    title: string;
    /** stacked only: the price on the right of the title. */
    meta?: string | null;
    /** The service names / «Женская стрижка · Гульнара Ташиева». */
    subtitle?: string | null;
    actionLabel: string;
    onAction: () => void;
    actionDisabled?: boolean;
    loading?: boolean;
    accessibilityLabel: string;
    style?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    // Outside a SafeAreaProvider (tests) there is no inset.
    const bottomInset = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
    const reduceMotion = useReducedMotion();
    const stacked = layout === 'stacked';

    const summary = (
        <View style={stacked ? styles.summaryStacked : styles.summary} accessibilityLiveRegion="polite" testID={testID ? `${testID}-summary` : undefined}>
            <View style={styles.titleRow}>
                <Text style={[stacked ? styles.time : styles.title, styles.shrink]} numberOfLines={stacked ? 2 : 1}>{title}</Text>
                {stacked && meta ? <Text style={styles.meta}>{meta}</Text> : null}
            </View>
            {subtitle ? <Text style={styles.subtitle} numberOfLines={1}>{subtitle}</Text> : null}
        </View>
    );

    const button = (
        <Button
            title={actionLabel}
            onPress={onAction}
            disabled={actionDisabled}
            loading={loading}
            fullWidth={stacked}
            style={stacked ? undefined : styles.inlineButton}
            testID={testID ? `${testID}-action` : undefined}
        />
    );

    return (
        <Animated.View
            entering={barEntering(reduceMotion)}
            exiting={barExiting(reduceMotion)}
            role="region"
            accessibilityLabel={accessibilityLabel}
            style={[styles.bar, { paddingBottom: Math.max(bottomInset, 10) }, style]}
            testID={testID}
        >
            {stacked ? (
                <View style={styles.stack}>
                    {summary}
                    {button}
                </View>
            ) : (
                <View style={styles.inline}>
                    {summary}
                    <View style={styles.buttonSlot}>{button}</View>
                </View>
            )}
        </Animated.View>
    );
}

const styles = StyleSheet.create({
    bar: {
        backgroundColor: colors.surface.card,
        borderTopWidth: 1,
        borderTopColor: colors.border.subtle,
        paddingTop: 10,
        paddingHorizontal: space.lg,
    },
    inline: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    stack: { gap: space.md },
    summary: { flex: 1, minWidth: 0, gap: space.xxs },
    // In a column `flex: 1` is a height of zero: the chosen time and the price were not drawn at all.
    summaryStacked: { gap: space.xxs },
    titleRow: { flexDirection: 'row', alignItems: 'baseline', gap: space.md },
    shrink: { flexShrink: 1 },
    title: { ...typeScale.bodyStrong, color: colors.text.primary, ...tabular },
    time: { ...typeScale.time, color: colors.text.primary },
    meta: { ...typeScale.caption, color: colors.text.secondary, marginLeft: 'auto', ...tabular },
    subtitle: { ...typeScale.caption, color: colors.text.secondary },
    buttonSlot: { flexShrink: 0 },
    inlineButton: { paddingHorizontal: 18 },
});
