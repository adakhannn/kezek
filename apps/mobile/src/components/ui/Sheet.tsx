import { Ionicons } from '@expo/vector-icons';
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Dimensions, Modal, PanResponder, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { motion, reEasing } from '../../constants/motion';
import { radii, space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import KeyboardArea from './KeyboardArea';

/** A drag down faster than this (dp per ms, = 800 dp/s) or past this share of the height closes the sheet. */
export const SHEET_DISMISS_VELOCITY = 0.8;
export const SHEET_DISMISS_SHARE = 0.3;

/** Whether a finished drag should close the sheet. */
export function shouldDismissSheet(dy: number, vy: number, height: number): boolean {
    return vy > SHEET_DISMISS_VELOCITY || (height > 0 && dy > height * SHEET_DISMISS_SHARE);
}

/**
 * A bottom sheet (direction C §3.9): surface, 16 top corners, a scrim behind, a `headline` title
 * with an optional «×» (44), content that scrolls. It slides up on a spring (300 ms, 0.8) and goes
 * down 180 ms ease-out; the scrim fades 200 ms. Drag the top part down to close (fast flick or 30 %
 * of the height); a tap on the scrim and Android back close it too. Reduced motion: it fades in
 * and out (120 ms), no sliding. The modal traps screen-reader focus while open.
 * The sheet stands on the keyboard while one is open.
 *
 * Keep it mounted and drive `visible`: the sheet animates out before it unmounts.
 */
export default function Sheet({
    visible,
    onClose,
    title,
    showClose = true,
    scrollable = true,
    children,
    contentStyle,
    testID,
}: {
    visible: boolean;
    onClose: () => void;
    title?: string;
    showClose?: boolean;
    /** false: the content lays itself out (a list with its own scroll). */
    scrollable?: boolean;
    children: ReactNode;
    contentStyle?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    const { t } = useLanguage();
    // Outside a SafeAreaProvider (tests) there is no inset.
    const bottomInset = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
    const reduceMotion = useReducedMotion();
    const [mounted, setMounted] = useState(visible);
    const offscreen = Dimensions.get('window').height;
    const translateY = useSharedValue(reduceMotion ? 0 : offscreen);
    const panelOpacity = useSharedValue(reduceMotion ? 0 : 1);
    const scrim = useSharedValue(0);
    const heightRef = useRef(0);
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;

    useEffect(() => {
        if (visible) setMounted(true);
    }, [visible]);

    useEffect(() => {
        if (!mounted) return;
        if (visible) {
            scrim.value = withTiming(1, { duration: reduceMotion ? motion.sheet.reducedDuration : motion.sheet.scrimDuration });
            if (reduceMotion) {
                translateY.value = 0;
                panelOpacity.value = withTiming(1, { duration: motion.sheet.reducedDuration });
            } else {
                panelOpacity.value = 1;
                translateY.value = withSpring(0, { duration: motion.sheet.duration, dampingRatio: motion.sheet.dampingRatio });
            }
            return;
        }
        const unmount = () => setMounted(false);
        scrim.value = withTiming(0, { duration: reduceMotion ? motion.sheet.reducedDuration : motion.sheet.leaveDuration });
        if (reduceMotion) {
            panelOpacity.value = withTiming(0, { duration: motion.sheet.reducedDuration }, (finished) => {
                if (finished) scheduleOnRN(unmount);
            });
        } else {
            translateY.value = withTiming(
                heightRef.current || offscreen,
                { duration: motion.sheet.leaveDuration, easing: reEasing.out },
                (finished) => {
                    if (finished) scheduleOnRN(unmount);
                },
            );
        }
    }, [mounted, visible, reduceMotion, offscreen, panelOpacity, scrim, translateY]);

    const drag = useMemo(
        () =>
            PanResponder.create({
                onMoveShouldSetPanResponder: (_event, gesture) => gesture.dy > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
                onPanResponderMove: (_event, gesture) => {
                    if (!reduceMotion) translateY.value = Math.max(0, gesture.dy);
                },
                onPanResponderRelease: (_event, gesture) => {
                    if (shouldDismissSheet(gesture.dy, gesture.vy, heightRef.current)) {
                        onCloseRef.current();
                        return;
                    }
                    translateY.value = withSpring(0, { duration: motion.sheet.duration, dampingRatio: motion.sheet.dampingRatio });
                },
            }),
        [reduceMotion, translateY],
    );

    const scrimStyle = useAnimatedStyle(() => ({ opacity: scrim.value }));
    const panelStyle = useAnimatedStyle(() => ({ opacity: panelOpacity.value, transform: [{ translateY: translateY.value }] }));

    if (!mounted) return null;

    return (
        <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
            <KeyboardArea style={styles.root}>
                <View style={styles.frame} testID={testID}>
                <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, scrimStyle]}>
                    <Pressable
                        style={StyleSheet.absoluteFill}
                        onPress={onClose}
                        accessibilityElementsHidden
                        importantForAccessibility="no"
                        testID={testID ? `${testID}-scrim` : undefined}
                    />
                </Animated.View>
                <Animated.View
                    style={[styles.panel, { paddingBottom: Math.max(bottomInset, space.lg) }, panelStyle]}
                    onLayout={(event) => {
                        heightRef.current = event.nativeEvent.layout.height;
                    }}
                    accessibilityViewIsModal
                >
                    <View {...drag.panHandlers} testID={testID ? `${testID}-handle` : undefined}>
                        <View style={styles.grabber} />
                        {title || showClose ? (
                            <View style={styles.header}>
                                {title ? (
                                    <Text style={styles.title} accessibilityRole="header" numberOfLines={2}>{title}</Text>
                                ) : <View style={styles.title} />}
                                {showClose ? (
                                    <Pressable
                                        onPress={onClose}
                                        accessibilityRole="button"
                                        accessibilityLabel={t('ui.sheet.close')}
                                        style={styles.close}
                                        testID={testID ? `${testID}-close` : undefined}
                                    >
                                        <Ionicons name="close" size={22} color={colors.text.primary} />
                                    </Pressable>
                                ) : null}
                            </View>
                        ) : null}
                    </View>
                    {scrollable ? (
                        <ScrollView
                            style={styles.scroll}
                            contentContainerStyle={[styles.content, contentStyle]}
                            keyboardShouldPersistTaps="handled"
                        >
                            {children}
                        </ScrollView>
                    ) : (
                        <View style={[styles.ownScroll, styles.content, contentStyle]}>{children}</View>
                    )}
                </Animated.View>
                </View>
            </KeyboardArea>
        </Modal>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1 },
    frame: { flex: 1, justifyContent: 'flex-end' },
    scrim: { backgroundColor: colors.surface.overlay },
    panel: {
        maxHeight: '90%',
        backgroundColor: colors.surface.card,
        borderTopLeftRadius: radii.sheet,
        borderTopRightRadius: radii.sheet,
    },
    grabber: {
        alignSelf: 'center',
        width: 36,
        height: 4,
        borderRadius: 2,
        marginTop: space.sm,
        backgroundColor: colors.border.light,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        paddingLeft: space.lg,
        paddingRight: space.xs,
        minHeight: MIN_TOUCH_TARGET + space.sm,
    },
    title: { ...typeScale.headline, color: colors.text.primary, flex: 1 },
    close: { width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
    scroll: { flexGrow: 0 },
    // Never taller than the sheet: the list inside scrolls, what is under it stays in view.
    ownScroll: { flexShrink: 1 },
    content: { paddingHorizontal: space.lg, paddingBottom: space.sm },
});
