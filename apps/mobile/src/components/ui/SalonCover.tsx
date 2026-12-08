import { useEffect, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { colors } from '../../constants/colors';
import { motion } from '../../constants/motion';
import { radii } from '../../constants/theme';
import { displayStorageUrl } from '../../lib/supabaseProxy';

/**
 * A salon's cover photo, 16:9 and cropped to fill (object-cover). It renders nothing without a URL
 * or after the image fails, so the screen falls back to its logo/monogram layout and still looks
 * finished. The photo fades in over a raised placeholder (180 ms). Decorative for screen readers.
 */
export default function SalonCover({ uri, radius = radii.card, style, testID }: {
    uri: string | null | undefined;
    radius?: number;
    style?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [uri]);
    const opacity = useSharedValue(0);
    useEffect(() => {
        opacity.value = 0;
    }, [uri, opacity]);
    const fade = useAnimatedStyle(() => ({ opacity: opacity.value }));

    if (!uri || failed) return null;

    return (
        <View
            style={[styles.frame, { borderRadius: radius }, style]}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            testID={testID}
        >
            <Animated.Image
                source={{ uri: displayStorageUrl(uri) }}
                style={[StyleSheet.absoluteFill, fade]}
                resizeMode="cover"
                onLoad={() => {
                    opacity.value = withTiming(1, { duration: motion.imageFade.duration });
                }}
                onError={() => setFailed(true)}
                accessibilityIgnoresInvertColors
                testID={testID ? `${testID}-image` : undefined}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    frame: { width: '100%', aspectRatio: 16 / 9, overflow: 'hidden', backgroundColor: colors.surface.elevated },
});
