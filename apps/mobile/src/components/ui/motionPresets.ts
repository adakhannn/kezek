import { FadeIn, Keyframe } from 'react-native-reanimated';

import { motion, reEasing } from '../../constants/motion';

/*
 * Layout animations shared by the primitives (docs/design/CLIENT_DESIGN_DIRECTION.md §2.7).
 * Each preset has a reduced-motion twin that keeps the fade only.
 */

/** `enter`: opacity 0 -> 1 and 8 dp up, 220 ms ease-out, staggered 30 ms for the first 6 items. */
export function enterAnimation(index: number, reduceMotion: boolean) {
    const delay = reduceMotion ? 0 : Math.min(Math.max(index, 0), motion.enter.maxStaggered - 1) * motion.enter.stagger;
    if (reduceMotion) return FadeIn.duration(motion.enter.duration);
    return new Keyframe({
        0: { opacity: 0, transform: [{ translateY: motion.enter.offsetY }] },
        100: { opacity: 1, transform: [{ translateY: 0 }], easing: reEasing.out },
    })
        .duration(motion.enter.duration)
        .delay(delay);
}

/** `select`: the check mark of a chosen chip or row pops 0.9 -> 1 with a fade. */
export function selectCheckAnimation(reduceMotion: boolean) {
    if (reduceMotion) return FadeIn.duration(motion.select.duration);
    return new Keyframe({
        0: { opacity: 0, transform: [{ scale: 0.9 }] },
        100: { opacity: 1, transform: [{ scale: 1 }], easing: reEasing.out },
    }).duration(motion.select.duration);
}

/** `swap`: content replacing a skeleton (or a summary line changing) fades in. */
export function swapAnimation() {
    return FadeIn.duration(motion.swap.duration);
}
