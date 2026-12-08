import type { ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors } from '../../constants/colors';
import { typeScale } from '../../constants/theme';

type EmptyStateProps = {
    icon?: keyof typeof Ionicons.glyphMap;
    title: string;
    message?: string;
    action?: ReactNode;
    compact?: boolean;
    /** danger: a failure (ErrorState); accent (default): nothing here yet (an ink icon on raised). */
    tone?: 'accent' | 'danger';
    style?: StyleProp<ViewStyle>;
};

/**
 * Direction C (§3.9): an icon 24 in a 48 raised circle, a `headline` title, one ink2 line and one
 * action — ink primary when it is the only action on the screen, otherwise outline.
 */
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
                    <Ionicons name={icon} size={24} color={tone === 'danger' ? colors.tone.danger.fg : colors.text.primary} />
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
        width: 48,
        height: 48,
        borderRadius: 24,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.surface.elevated,
    },
    iconWrapDanger: {
        backgroundColor: colors.tone.danger.bg,
    },
    iconWrapCompact: {},
    title: {
        marginTop: colors.layout.space3,
        ...typeScale.headline,
        color: colors.text.primary,
        textAlign: 'center',
    },
    titleCompact: {},
    message: {
        maxWidth: 320,
        marginTop: colors.layout.space1,
        ...typeScale.body,
        color: colors.text.secondary,
        textAlign: 'center',
    },
    action: {
        marginTop: colors.layout.space4,
        width: '100%',
    },
});
