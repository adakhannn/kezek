import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withDelay,
    withSpring,
    withTiming,
} from 'react-native-reanimated';

import { colors } from '../../constants/colors';
import { motion, reEasing } from '../../constants/motion';

/**
 * The booking-created mark: a ring in the logo ribbon and a check inside. On mount the ring grows
 * in over 420 ms and the check springs 0.9 -> 1; with reduced motion both only fade in. The haptic
 * belongs to the caller (it fires once, when the booking is created).
 */
export default function SuccessCheck({ size = 96, accessibilityLabel, style, testID }: {
    size?: number;
    accessibilityLabel: string;
    style?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    const reduceMotion = useReducedMotion();
    const ring = useSharedValue(0);
    const check = useSharedValue(0);

    useEffect(() => {
        ring.value = withTiming(1, { duration: motion.success.ringDuration, easing: reEasing.out });
        check.value = reduceMotion
            ? withTiming(1, { duration: motion.success.ringDuration })
            : withDelay(motion.success.titleDelay, withSpring(1, motion.success.check));
    }, [ring, check, reduceMotion]);

    const ringStyle = useAnimatedStyle(() => ({
        opacity: ring.value,
        transform: [{ scale: reduceMotion ? 1 : 0.8 + 0.2 * ring.value }],
    }));
    const checkStyle = useAnimatedStyle(() => ({
        opacity: Math.min(1, check.value),
        transform: [{ scale: reduceMotion ? 1 : 0.9 + 0.1 * check.value }],
    }));

    const ringWidth = Math.max(3, Math.round(size / 24));
    const round = { width: size, height: size, borderRadius: size / 2 };
    const inner = size - ringWidth * 2;

    return (
        <View
            style={[round, styles.center, style]}
            accessible
            accessibilityRole="image"
            accessibilityLabel={accessibilityLabel}
            testID={testID}
        >
            <Animated.View style={[StyleSheet.absoluteFill, ringStyle]}>
                <LinearGradient colors={colors.brand.ribbon} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[round, styles.center]}>
                    <View style={{ width: inner, height: inner, borderRadius: inner / 2, backgroundColor: colors.surface.page }} />
                </LinearGradient>
            </Animated.View>
            <Animated.View style={checkStyle}>
                <Ionicons name="checkmark" size={Math.round(size * 0.5)} color={colors.text.primary} />
            </Animated.View>
        </View>
    );
}

const styles = StyleSheet.create({
    center: { alignItems: 'center', justifyContent: 'center' },
});
