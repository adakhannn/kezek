import { Easing } from 'react-native';
import { cubicBezier, Easing as ReEasing } from 'react-native-reanimated';

import { colors } from './colors';

/*
 * Motion tokens (docs/design/CLIENT_DESIGN_DIRECTION.md §6, direction C). New work animates with Reanimated 4
 * and these values; `easing` (core Animated) stays for the few legacy users (Toast and sheets).
 * Reduced motion keeps only opacity and colour changes: translate, scale, stagger and overshoot go.
 */
export const motion = {
    durations: {
        fast: colors.motion.fast,
        base: colors.motion.base,
        slow: colors.motion.slow,
    },
    /** Press scale: `subtle` rows and cards, `firm` buttons, `small` tiles, slots, day chips and +/✓. */
    pressScale: {
        subtle: 0.98,
        firm: 0.97,
        small: 0.95,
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

    /**
     * Press-in feedback on anything pressable: 100 ms ease-out in, a spring back on release.
     * Reduced motion: no scale, opacity 0.85 while pressed.
     */
    press: { scale: 0.97, duration: 100, reducedOpacity: 0.85, release: { duration: 220, dampingRatio: 0.7 } },
    /** The + of a service row turns into ✓: icon cross-fade, the check pops 0.8 -> 1 on a spring. */
    check: { fade: 120, fromScale: 0.8, spring: { duration: 240, dampingRatio: 0.6 } },
    /**
     * Availability strip fill on first appearance: each cell scaleX 0 -> 1 from the left, staggered,
     * the whole strip within `maxTotal`; the now tick fades in after the last cell. Data refresh
     * cross-fades colours only. Reduced motion: the strip fades in filled.
     */
    strip: { cellDuration: 320, stagger: 10, maxTotal: 600, tickFade: 160, reducedFade: 120 },
    /** Day count bars grow to their value when the counts arrive. */
    dayBar: { duration: 240 },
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
    /** Sheets and bottom bars: spring up, 180 ms ease-out down, scrim fade; reduced motion fades only. */
    sheet: { duration: 300, dampingRatio: 0.8, leaveDuration: 180, scrimDuration: 200, reducedDuration: 120 },
    /** The salon page header title fades in when the identity scrolls away. */
    headerTitle: { duration: 160 },
    /** Skeleton pulse: opacity 0.6 <-> 1 over 1.2 s (opacity only, so it stays with reduced motion). */
    skeleton: { period: 1200, minOpacity: 0.6 },
    success: { ringDuration: 420, check: { duration: 400, dampingRatio: 0.7 }, titleDelay: 200 },
    /** Images fade in over their placeholder. */
    imageFade: { duration: 180 },
} as const;

/** Reanimated easings: ease-out for entering, ease-in-out for things moving on screen. Never ease-in. */
export const reEasing = {
    out: ReEasing.bezier(0.23, 1, 0.32, 1),
    inOut: ReEasing.bezier(0.77, 0, 0.175, 1),
    /** Strip cells filling from the left. */
    strip: ReEasing.bezier(0.2, 0.8, 0.2, 1),
} as const;

/** The same curves as CSS timing functions for Reanimated CSS transitions. */
export const cssEasing = {
    out: cubicBezier(0.23, 1, 0.32, 1),
    inOut: cubicBezier(0.77, 0, 0.175, 1),
} as const;
