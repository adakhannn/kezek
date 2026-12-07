import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import Animated, { useReducedMotion } from 'react-native-reanimated';

import { enterAnimation } from './motionPresets';

/**
 * Wraps one item of a list (or a step's content) so it `enter`s on mount: fade in and rise 8 dp,
 * staggered by `index` (30 ms, the first six items only). It animates only when it mounts, so a
 * refetch that keeps the same keys does not replay it. Reduced motion: fade only, no stagger.
 */
export default function EnterView({ index = 0, children, style, testID }: {
    index?: number;
    children: ReactNode;
    style?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    const reduceMotion = useReducedMotion();
    return (
        <Animated.View entering={enterAnimation(index, reduceMotion)} style={style} testID={testID}>
            {children}
        </Animated.View>
    );
}
