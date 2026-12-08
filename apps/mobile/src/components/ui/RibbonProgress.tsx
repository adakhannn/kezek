import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useReducedMotion } from 'react-native-reanimated';

import { colors } from '../../constants/colors';
import { cssEasing, motion } from '../../constants/motion';

/**
 * The 3 dp progress line of the booking flow: the filled part uncovers the logo ribbon laid across
 * the whole track (so the colours keep their place on every step), the rest is a hairline. The fill grows over 280 ms ease-in-out (instant with reduced motion). Screen readers
 * hear a progress bar named by `label` («Шаг 2 из 5: Услуга»).
 */
export default function RibbonProgress({ step, total, label, style, testID }: {
    /** 1-based current step. */
    step: number;
    total: number;
    label: string;
    style?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    const reduceMotion = useReducedMotion();
    const safeTotal = Math.max(1, total);
    const current = Math.min(Math.max(step, 0), safeTotal);
    const percent = (current / safeTotal) * 100;
    return (
        <View
            style={[styles.track, style]}
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={label}
            accessibilityValue={{ min: 0, max: safeTotal, now: current }}
            testID={testID}
        >
            <Animated.View
                style={[
                    styles.fill,
                    {
                        width: `${percent}%`,
                        transitionProperty: 'width',
                        transitionDuration: reduceMotion ? 0 : motion.progress.duration,
                        transitionTimingFunction: cssEasing.inOut,
                    },
                ]}
                testID={testID ? `${testID}-fill` : undefined}
            >
                {/* The ribbon spans the whole track and the fill only uncovers it, so 2 of 3 shows
                    orange → magenta, not the whole gradient squeezed into two thirds. */}
                {current > 0 ? (
                    <LinearGradient
                        colors={colors.brand.ribbon}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={[styles.ribbon, { width: `${(safeTotal / current) * 100}%` }]}
                        testID={testID ? `${testID}-ribbon` : undefined}
                    />
                ) : null}
            </Animated.View>
        </View>
    );
}

const styles = StyleSheet.create({
    track: { height: 3, borderRadius: 2, backgroundColor: colors.border.subtle, overflow: 'hidden' },
    fill: { height: 3, borderRadius: 2, overflow: 'hidden' },
    ribbon: { position: 'absolute', left: 0, top: 0, bottom: 0 },
});
