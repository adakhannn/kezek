import { View, Text, StyleSheet, Animated, Pressable } from 'react-native';
import { useCallback, useContext, useEffect, useRef } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { motion } from '../../constants/motion';
import { elevation, layout, radii, space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

type ToastProps = {
    message: string;
    type?: ToastType;
    visible: boolean;
    onHide: () => void;
    /** Overrides the reading-time duration (ms). */
    duration?: number;
    /** Changes for every shown toast, so the same text shown twice restarts its timer. */
    showId?: number;
};

const MIN_DURATION_MS = 3000;
const MIN_ERROR_DURATION_MS = 5000;
const MAX_DURATION_MS = 10000;
/** About 15 characters a second: a comfortable reading pace for a short notice. */
const MS_PER_CHARACTER = 65;
const BASE_READING_MS = 1500;

/**
 * How long a toast stays: long enough to read its text (min 3 s), errors and warnings longer
 * (min 5 s), never more than 10 s. The user can dismiss it earlier by tapping it.
 */
export function toastDuration(message: string, type: ToastType = 'info'): number {
    const reading = BASE_READING_MS + message.trim().length * MS_PER_CHARACTER;
    const min = type === 'error' || type === 'warning' ? MIN_ERROR_DURATION_MS : MIN_DURATION_MS;
    return Math.min(MAX_DURATION_MS, Math.max(min, reading));
}

const TONE_BY_TYPE = {
    success: { icon: 'checkmark-circle' as const, tone: colors.tone.success },
    error: { icon: 'alert-circle' as const, tone: colors.tone.danger },
    warning: { icon: 'warning' as const, tone: colors.tone.warning },
    info: { icon: 'information-circle' as const, tone: colors.tone.info },
};

/**
 * One app-wide notice. Opaque (raised surface, tone accent on the edge and icon) so it stays
 * readable over any screen, placed below the navigation header so it never covers the title,
 * and dismissible by a tap.
 */
export default function Toast({ message, type = 'info', visible, onHide, duration, showId }: ToastProps) {
    const { t } = useLanguage();
    const fadeAnim = useRef(new Animated.Value(0)).current;
    const hidingRef = useRef(false);
    // Outside a SafeAreaProvider (tests) there is no inset.
    const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 0, left: 0, right: 0 };
    const visibleFor = duration ?? toastDuration(message, type);

    const hide = useCallback(() => {
        if (hidingRef.current) return;
        hidingRef.current = true;
        Animated.timing(fadeAnim, {
            toValue: 0,
            duration: motion.durations.base,
            easing: motion.easing.standard,
            useNativeDriver: true,
        }).start(() => {
            onHide();
        });
    }, [fadeAnim, onHide]);

    useEffect(() => {
        if (!visible) return undefined;
        hidingRef.current = false;
        fadeAnim.stopAnimation();
        Animated.timing(fadeAnim, {
            toValue: 1,
            duration: motion.durations.base,
            easing: motion.easing.emphasized,
            useNativeDriver: true,
        }).start();

        const timer = setTimeout(hide, visibleFor);
        return () => clearTimeout(timer);
    }, [visible, message, type, visibleFor, showId, fadeAnim, hide]);

    if (!visible) return null;

    const config = TONE_BY_TYPE[type];

    return (
        <Animated.View
            accessibilityLiveRegion={type === 'error' ? 'assertive' : 'polite'}
            accessibilityRole={type === 'error' ? 'alert' : 'text'}
            style={[
                styles.container,
                {
                    // Below the status bar / notch and the navigation header, inside the side cut-outs.
                    top: insets.top + layout.headerHeight + space.sm,
                    left: layout.gutter + insets.left,
                    right: layout.gutter + insets.right,
                    opacity: fadeAnim,
                    transform: [
                        {
                            translateY: fadeAnim.interpolate({
                                inputRange: [0, 1],
                                outputRange: [-motion.offsets.toastY, 0],
                            }),
                        },
                    ],
                },
            ]}
        >
            <Pressable
                onPress={hide}
                accessibilityRole="button"
                accessibilityLabel={`${message}. ${t('cabinet.ui.closeNotice')}`}
                accessibilityHint={t('cabinet.ui.closeNoticeHint')}
                testID="toast"
                style={[styles.toast, { borderLeftColor: config.tone.fg }]}
            >
                <Ionicons name={config.icon} size={20} color={config.tone.fg} />
                <Text style={styles.message}>{message}</Text>
                <View style={styles.close}>
                    <Ionicons name="close" size={18} color={colors.text.secondary} />
                </View>
            </Pressable>
        </Animated.View>
    );
}

const styles = StyleSheet.create({
    container: {
        position: 'absolute',
        zIndex: 9999,
    },
    toast: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: MIN_TOUCH_TARGET,
        paddingVertical: space.md,
        paddingLeft: space.lg,
        paddingRight: space.sm,
        borderRadius: radii.card,
        borderWidth: 1,
        borderColor: colors.border.light,
        borderLeftWidth: space.xs,
        // Opaque: the page under the toast never shows through the text.
        backgroundColor: colors.surface.elevated,
        ...elevation.floating,
    },
    message: {
        ...typeScale.body,
        color: colors.text.primary,
        marginLeft: space.md,
        flex: 1,
    },
    close: {
        width: 32,
        height: 32,
        alignItems: 'center',
        justifyContent: 'center',
        marginLeft: space.sm,
    },
});
