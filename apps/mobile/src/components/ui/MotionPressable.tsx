import { Pressable, PressableProps, StyleProp, StyleSheet, ViewStyle } from 'react-native';
import Animated, { type CSSTransitionProperties, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';

import { motion, reEasing } from '../../constants/motion';

type MotionPressableProps = PressableProps & {
    children: React.ReactNode;
    /** Styles the inner (animated) view: layout props like `flex` on the pressable itself do nothing. */
    style?: StyleProp<ViewStyle>;
    /** `firm` (0.97) buttons; `subtle` (0.98) rows and cards; `small` (0.95) tiles, slots, day chips, +/✓. */
    scale?: 'subtle' | 'firm' | 'small';
    /** Fade background and border colour changes over 160 ms (`select`): chips, slots, option rows. */
    animateColors?: boolean;
};

const COLOR_TRANSITION: CSSTransitionProperties = {
    transitionProperty: ['backgroundColor', 'borderColor'],
    transitionDuration: motion.select.duration,
};

/**
 * A pressable that answers on press-in: it scales down 100 ms ease-out and springs back on release
 * (direction C §6). With reduced motion it dims to 0.85 instead of scaling (opacity only).
 */
export default function MotionPressable({
    children,
    style,
    disabled,
    scale = 'firm',
    animateColors = false,
    onPressIn,
    onPressOut,
    ...props
}: MotionPressableProps) {
    const reduceMotion = useReducedMotion();
    const pressScale = useSharedValue(1);
    const pressOpacity = useSharedValue(1);
    const accessibilityState = {
        ...props.accessibilityState,
        disabled: disabled ?? props.accessibilityState?.disabled,
    };

    // The animated style wins over `style`: a dimmed (disabled) button must stay dimmed.
    const ownOpacity = StyleSheet.flatten<ViewStyle>(style)?.opacity;
    const baseOpacity = typeof ownOpacity === 'number' ? ownOpacity : 1;

    const animatedStyle = useAnimatedStyle(() => ({
        opacity: baseOpacity * pressOpacity.value,
        transform: [{ scale: pressScale.value }],
    }));

    const animate = (pressed: boolean) => {
        const timing = { duration: motion.press.duration, easing: reEasing.out };
        if (reduceMotion) {
            pressOpacity.value = withTiming(pressed ? motion.press.reducedOpacity : 1, timing);
            return;
        }
        pressScale.value = pressed
            ? withTiming(motion.pressScale[scale], timing)
            : withSpring(1, motion.press.release);
    };

    return (
        <Pressable
            {...props}
            disabled={disabled}
            accessibilityRole={props.accessibilityRole ?? 'button'}
            accessibilityState={accessibilityState}
            onPressIn={(event) => {
                if (!disabled) animate(true);
                onPressIn?.(event);
            }}
            onPressOut={(event) => {
                animate(false);
                onPressOut?.(event);
            }}
        >
            <Animated.View style={[style, animateColors ? COLOR_TRANSITION : null, animatedStyle]}>{children}</Animated.View>
        </Pressable>
    );
}
