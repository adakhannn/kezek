import { useState } from 'react';
import { Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors } from '../constants/colors';
import { FONT_FAMILY } from '../constants/theme';
import { logDebug } from '../lib/log';

/*
 * The Kezek logo. `wordmark` (people mark + «Kezek», no «CRM СИСТЕМА» tagline) is what clients see;
 * `mark` is the people icon alone (sign-in, splash); `full` is the original artwork with the tagline,
 * kept for business-facing places. Heights follow the asset proportions (wordmark 187x48, mark 82x56).
 */
const ASSETS = {
    full: { source: require('../../assets/logo.png'), ratio: 1001 / 271 },
    wordmark: { source: require('../../assets/logo-wordmark.png'), ratio: 187 / 48 },
    mark: { source: require('../../assets/logo-mark.png'), ratio: 82 / 56 },
} as const;

export type LogoVariant = keyof typeof ASSETS;

export default function Logo({ variant = 'full', height, style, accessibilityLabel = 'Kezek' }: {
    variant?: LogoVariant;
    /** Image height in dp; defaults: full 48, wordmark 24, mark 56. */
    height?: number;
    style?: StyleProp<ViewStyle>;
    accessibilityLabel?: string;
}) {
    const [imageError, setImageError] = useState(false);
    const asset = ASSETS[variant];
    const h = height ?? (variant === 'wordmark' ? 24 : variant === 'mark' ? 56 : 48);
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
                    style={{ height: h, width: variant === 'full' ? Math.min(w, 200) : w }}
                    resizeMode="contain"
                    onError={(error) => {
                        logDebug('Logo', 'Image load error', error);
                        setImageError(true);
                    }}
                    testID={`logo-${variant}`}
                />
            ) : (
                // A text fallback if the image cannot load: plain, no gradient.
                <Text style={[styles.text, { fontSize: Math.max(18, Math.round(h * 0.7)) }]}>Kezek</Text>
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
