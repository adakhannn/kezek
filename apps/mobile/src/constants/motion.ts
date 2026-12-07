import { Easing } from 'react-native';
import { cubicBezier, Easing as ReEasing } from 'react-native-reanimated';

import { colors } from './colors';

/*
 * Motion tokens (docs/design/CLIENT_DESIGN_DIRECTION.md §2.7). New work animates with Reanimated 4
 * and these values; `easing` (core Animated) stays for the few legacy users (Toast and sheets).
 * Reduced motion keeps only opacity and colour changes: translate, scale, stagger and overshoot go.
 */
export const motion = {
    durations: {
        fast: colors.motion.fast,
        base: colors.motion.base,
        slow: colors.motion.slow,
    },
    pressScale: {
        subtle: 0.985,
        firm: 0.97,
    },
    offsets: {
        toastY: 12,
    },
    easing: {
        standard: Easing.out(Easing.cubic),
        emphasized: Easing.inOut(Easing.cubic),
    },
    spring: {
        damping: 18,
        stiffness: 280,
        mass: 0.7,
    },

    /** Press-in feedback on anything pressable. */
    press: { scale: 0.97, duration: 120, reducedOpacity: 0.8 },
    /** Colour/border change of a selected chip, slot, day or row. */
    select: { duration: 160 },
    /** First appearance of a list or of step content. Stagger stops after `maxStaggered` items. */
    enter: { duration: 220, offsetY: 8, stagger: 30, maxStaggered: 6 },
    /** Cross-fade: skeleton -> content, summary text. */
    swap: { duration: 180 },
    /** The booking progress line. */
    progress: { duration: 280 },
    /** A single choice shows selected this long before the flow moves on. */
    autoAdvance: { delay: 180 },
    sheet: { duration: 300, dampingRatio: 0.8 },
    success: { ringDuration: 420, check: { duration: 400, dampingRatio: 0.7 }, titleDelay: 200 },
    /** Images fade in over their placeholder. */
    imageFade: { duration: 180 },
} as const;

/** Reanimated easings: ease-out for entering, ease-in-out for things moving on screen. Never ease-in. */
export const reEasing = {
    out: ReEasing.bezier(0.23, 1, 0.32, 1),
    inOut: ReEasing.bezier(0.77, 0, 0.175, 1),
} as const;

/** The same curves as CSS timing functions for Reanimated CSS transitions. */
export const cssEasing = {
    out: cubicBezier(0.23, 1, 0.32, 1),
    inOut: cubicBezier(0.77, 0, 0.175, 1),
} as const;
