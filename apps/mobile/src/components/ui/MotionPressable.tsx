import { Pressable, PressableProps, StyleProp, ViewStyle } from 'react-native';
import Animated, { type CSSTransitionProperties, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';

import { motion, reEasing } from '../../constants/motion';

type MotionPressableProps = PressableProps & {
    children: React.ReactNode;
    /** Styles the inner (animated) view: layout props like `flex` on the pressable itself do nothing. */
    style?: StyleProp<ViewStyle>;
    /** `firm` (0.97) for buttons, rows and cards; `subtle` (0.985) for large surfaces. */
    scale?: 'subtle' | 'firm';
    /** Fade background and border colour changes over 160 ms (`select`): chips, slots, option rows. */
    animateColors?: boolean;
};

const COLOR_TRANSITION: CSSTransitionProperties = {
    transitionProperty: ['backgroundColor', 'borderColor'],
    transitionDuration: motion.select.duration,
};

/**
 * A pressable that answers on press-in: it scales down 120 ms ease-out and commits on press-out.
 * With reduced motion it dims instead of scaling (opacity only).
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

    const animatedStyle = useAnimatedStyle(() => ({
        opacity: pressOpacity.value,
        transform: [{ scale: pressScale.value }],
    }));

    const animate = (pressed: boolean) => {
        const timing = { duration: motion.press.duration, easing: reEasing.out };
        if (reduceMotion) {
            pressOpacity.value = withTiming(pressed ? motion.press.reducedOpacity : 1, timing);
            return;
        }
        pressScale.value = withTiming(pressed ? motion.pressScale[scale] : 1, timing);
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
