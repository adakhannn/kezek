import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { colors } from '../../constants/colors';
import { motion } from '../../constants/motion';
import { FONT_FAMILY, radii } from '../../constants/theme';
import { displayStorageUrl } from '../../lib/supabaseProxy';
import { monogramColors, monogramLetter } from './monogram';

type Source = 'cover' | 'logo' | 'monogram';

const BOX = {
    48: { radius: radii.chip, letter: 20, line: 26 },
    72: { radius: radii.card, letter: 28, line: 34 },
} as const;

/** The first source that has a URL and has not failed: cover, then logo, then the monogram. */
export function salonThumbSource(coverUrl: string | null | undefined, logoUrl: string | null | undefined, failed: ReadonlySet<Source>): Source {
    if (coverUrl && !failed.has('cover')) return 'cover';
    if (logoUrl && !failed.has('logo')) return 'logo';
    return 'monogram';
}

/**
 * A salon's square visual (direction C §3.8): the cover photo (centre crop) → the logo (contained
 * on a surface square, 6 dp inside) → the one-letter monogram. Never an empty box: the box has its
 * size before an image loads, the monogram sits underneath while a photo fades in (180 ms), and a
 * failed image falls back to the next source without a jump. Decorative next to the salon name;
 * with `onPress` (the salon page's 72 cover) it becomes a button with `accessibilityLabel`.
 */
export default function SalonThumb({ size = 48, name, coverUrl, logoUrl, onPress, accessibilityLabel, style, testID }: {
    size?: 48 | 72;
    name: string | null | undefined;
    coverUrl?: string | null;
    logoUrl?: string | null;
    onPress?: () => void;
    accessibilityLabel?: string;
    style?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    const [failed, setFailed] = useState<ReadonlySet<Source>>(() => new Set());
    useEffect(() => setFailed(new Set()), [coverUrl, logoUrl]);
    const source = salonThumbSource(coverUrl, logoUrl, failed);
    const uri = source === 'cover' ? coverUrl : source === 'logo' ? logoUrl : null;

    const opacity = useSharedValue(0);
    useEffect(() => {
        opacity.value = 0;
    }, [uri, opacity]);
    const fade = useAnimatedStyle(() => ({ opacity: opacity.value }));

    const box = BOX[size];
    const tint = monogramColors(name);
    const frame = { width: size, height: size, borderRadius: box.radius };

    const visual = (
        <View
            style={[styles.frame, frame, { backgroundColor: tint.bg }, onPress ? null : style]}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            testID={testID}
        >
            <Text
                style={[styles.letter, { color: tint.fg, fontSize: box.letter, lineHeight: box.line }]}
                allowFontScaling={false}
                testID={testID ? `${testID}-monogram` : undefined}
            >
                {monogramLetter(name)}
            </Text>
            {uri ? (
                <Animated.View style={[StyleSheet.absoluteFill, source === 'logo' ? styles.logoPad : null, fade]}>
                    <Animated.Image
                        key={uri}
                        source={{ uri: displayStorageUrl(uri) }}
                        style={styles.image}
                        resizeMode={source === 'logo' ? 'contain' : 'cover'}
                        onLoad={() => {
                            opacity.value = withTiming(1, { duration: motion.imageFade.duration });
                        }}
                        onError={() => setFailed((current) => new Set(current).add(source))}
                        accessibilityIgnoresInvertColors
                        testID={testID ? `${testID}-${source}` : undefined}
                    />
                </Animated.View>
            ) : null}
        </View>
    );

    if (!onPress) return visual;
    return (
        <Pressable onPress={onPress} accessibilityRole="imagebutton" accessibilityLabel={accessibilityLabel} style={style}>
            {visual}
        </Pressable>
    );
}

const styles = StyleSheet.create({
    frame: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
    letter: { fontFamily: FONT_FAMILY, fontWeight: '600' },
    logoPad: { padding: 6, backgroundColor: colors.surface.card },
    image: { width: '100%', height: '100%' },
});
