import type { ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors } from '../../constants/colors';
import { FONT_FAMILY } from '../../constants/theme';

type EmptyStateProps = {
    icon?: keyof typeof Ionicons.glyphMap;
    title: string;
    message?: string;
    action?: ReactNode;
    compact?: boolean;
    /** danger: a failure (ErrorState); accent (default): nothing here yet. */
    tone?: 'accent' | 'danger';
    style?: StyleProp<ViewStyle>;
};

export default function EmptyState({
    icon = 'document-text',
    title,
    message,
    action,
    compact = false,
    tone = 'accent',
    style,
}: EmptyStateProps) {
    return (
        <View style={[styles.container, compact && styles.containerCompact, style]}>
            <View
                accessible
                accessibilityRole="text"
                accessibilityLabel={[title, message].filter(Boolean).join('. ')}
                style={styles.summary}
            >
                <View
                    importantForAccessibility="no"
                    style={[styles.iconWrap, compact && styles.iconWrapCompact, tone === 'danger' && styles.iconWrapDanger]}
                >
                    <Ionicons name={icon} size={compact ? 28 : 32} color={tone === 'danger' ? colors.tone.danger.fg : colors.tone.accent.fg} />
                </View>
                <Text importantForAccessibility="no" style={[styles.title, compact && styles.titleCompact]}>
                    {title}
                </Text>
                {message ? <Text importantForAccessibility="no" style={styles.message}>{message}</Text> : null}
            </View>
            {action ? <View style={styles.action}>{action}</View> : null}
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        justifyContent: 'center',
        alignItems: 'center',
        padding: colors.layout.space8,
    },
    containerCompact: {
        paddingVertical: colors.layout.space6,
        paddingHorizontal: colors.layout.space5,
    },
    summary: {
        alignItems: 'center',
    },
    iconWrap: {
        width: 72,
        height: 72,
        borderRadius: 36,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.tone.accent.bg,
    },
    iconWrapDanger: {
        backgroundColor: colors.tone.danger.bg,
    },
    iconWrapCompact: {
        width: 64,
        height: 64,
        borderRadius: 32,
    },
    title: {
        marginTop: colors.layout.space4,
        fontFamily: FONT_FAMILY,
        fontSize: 17,
        lineHeight: 22,
        fontWeight: '600',
        color: colors.text.primary,
        textAlign: 'center',
    },
    titleCompact: {
        fontFamily: FONT_FAMILY,
        fontSize: 16,
    },
    message: {
        maxWidth: 320,
        marginTop: colors.layout.space2,
        fontFamily: FONT_FAMILY,
        fontSize: 14,
        lineHeight: 20,
        color: colors.text.secondary,
        textAlign: 'center',
    },
    action: {
        marginTop: colors.layout.space4,
        width: '100%',
    },
});
