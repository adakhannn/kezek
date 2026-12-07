import { useEffect, useState } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { colors } from '../../constants/colors';
import { motion } from '../../constants/motion';
import { FONT_FAMILY } from '../../constants/theme';
import { displayStorageUrl } from '../../lib/supabaseProxy';
import { monogramColors } from './monogram';

/** Two letters of a name: "Айгерим Касымова" -> "АК", "Bolot" -> "BO". */
export function initialsOf(name: string | null | undefined): string {
    const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return '?';
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

type AvatarProps = {
    name?: string | null;
    uri?: string | null;
    /** Diameter in dp: 32 dense lists, 40 lists (default), 56 headers, 88 profile. */
    size?: number;
    /** A ring in the accent color (selected, "you"). */
    ring?: boolean;
    style?: StyleProp<ViewStyle>;
    testID?: string;
};

/**
 * A person's photo, or their initials on a stable muted colour. The initials stay underneath as the
 * placeholder and the photo fades in over them (180 ms), so nothing jumps; a failed photo leaves them.
 */
export default function Avatar({ name, uri, size = 40, ring = false, style, testID }: AvatarProps) {
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [uri]);
    const label = name ?? '';
    const box = { width: size, height: size, borderRadius: size / 2 };
    const showImage = Boolean(uri) && !failed;
    const tint = monogramColors(label);
    const imageOpacity = useSharedValue(0);
    useEffect(() => {
        imageOpacity.value = 0;
    }, [uri, imageOpacity]);
    const fade = useAnimatedStyle(() => ({ opacity: imageOpacity.value }));
    return (
        <View
            style={[styles.wrap, box, { backgroundColor: tint.bg }, ring ? styles.ring : null, style]}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            testID={testID}
        >
            <Text style={[styles.initials, { color: tint.fg, fontSize: Math.max(11, Math.round(size * 0.38)) }]} allowFontScaling={false}>
                {initialsOf(label)}
            </Text>
            {showImage ? (
                <Animated.Image
                    source={{ uri: displayStorageUrl(uri!) }}
                    style={[StyleSheet.absoluteFill, box, fade]}
                    onLoad={() => {
                        imageOpacity.value = withTiming(1, { duration: motion.imageFade.duration });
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
    wrap: {
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        backgroundColor: colors.surface.elevated,
    },
    ring: { borderWidth: 2, borderColor: colors.selected.border },
    initials: { fontFamily: FONT_FAMILY, fontWeight: '600', letterSpacing: 0.3 },
});
