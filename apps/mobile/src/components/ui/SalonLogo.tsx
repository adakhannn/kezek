import { useEffect, useState } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { motion } from '../../constants/motion';
import { FONT_FAMILY } from '../../constants/theme';
import { displayStorageUrl } from '../../lib/supabaseProxy';
import { monogramColors, monogramLetter } from './monogram';

/**
 * A salon's logo in a soft square (radius 14 at 56), or its monogram — the first letter of the name
 * on a muted fill picked from the name. The monogram stays underneath while the logo fades in, and
 * comes back if the logo fails. Decorative: the salon's name is read by the row that holds it.
 */
export default function SalonLogo({ name, uri, size = 56, style, testID }: {
    name: string | null | undefined;
    uri?: string | null;
    /** 32 recent places, 56 cards (default), 72 the salon page. */
    size?: number;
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
    const tint = monogramColors(name);
    const box = { width: size, height: size, borderRadius: Math.round(size / 4) };
    const showImage = Boolean(uri) && !failed;
    return (
        <View
            style={[styles.wrap, box, { backgroundColor: tint.bg }, style]}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            testID={testID}
        >
            <Text
                style={[styles.letter, { color: tint.fg, fontSize: Math.round(size * 0.42), lineHeight: Math.round(size * 0.52) }]}
                allowFontScaling={false}
            >
                {monogramLetter(name)}
            </Text>
            {showImage ? (
                <Animated.Image
                    source={{ uri: displayStorageUrl(uri!) }}
                    style={[StyleSheet.absoluteFill, box, fade]}
                    resizeMode="cover"
                    onLoad={() => {
                        opacity.value = withTiming(1, { duration: motion.imageFade.duration });
                    }}
                    onError={() => setFailed(true)}
                    accessibilityIgnoresInvertColors
                    testID={testID ? `${testID}-image` : undefined}
                />
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    wrap: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
    letter: { fontFamily: FONT_FAMILY, fontWeight: '600' },
});
