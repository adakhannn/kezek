import { useState } from 'react';
import { Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors } from '../constants/colors';
import { FONT_FAMILY } from '../constants/theme';
import { logDebug } from '../lib/log';

/*
 * The Kelchi logo for the dark theme, the only one of the app: `wordmark` is the sign with the word, `mark` is the
 * sign alone. Both pictures come from scripts/render-brand-images.mjs (rules: docs/brand/README.md); heights follow
 * their proportions (157x48 and 52x56).
 */
const ASSETS = {
    wordmark: { source: require('../../assets/logo-wordmark.png'), ratio: 157 / 48 },
    mark: { source: require('../../assets/logo-mark.png'), ratio: 52 / 56 },
} as const;

export type LogoVariant = keyof typeof ASSETS;

export default function Logo({ variant = 'wordmark', height, style, accessibilityLabel = 'Kelchi' }: {
    variant?: LogoVariant;
    /** Image height in dp; defaults: wordmark 28, mark 56. */
    height?: number;
    style?: StyleProp<ViewStyle>;
    accessibilityLabel?: string;
}) {
    const [imageError, setImageError] = useState(false);
    const asset = ASSETS[variant];
    const h = height ?? (variant === 'wordmark' ? 28 : 56);
    const w = Math.round(h * asset.ratio);

    return (
        <View
            style={[styles.container, style]}
            accessible
            accessibilityRole="image"
            accessibilityLabel={accessibilityLabel}
        >
            {!imageError ? (
                <Image
                    source={asset.source}
                    style={{ height: h, width: w }}
                    resizeMode="contain"
                    onError={(error) => {
                        logDebug('Logo', 'Image load error', error);
                        setImageError(true);
                    }}
                    testID={`logo-${variant}`}
                />
            ) : (
                // A text fallback if the image cannot load: plain.
                <Text style={[styles.text, { fontSize: Math.max(18, Math.round(h * 0.7)) }]}>Kelchi</Text>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    text: {
        fontFamily: FONT_FAMILY,
        fontWeight: '700',
        color: colors.text.primary,
    },
});
