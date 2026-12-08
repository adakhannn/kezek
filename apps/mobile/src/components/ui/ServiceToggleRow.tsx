import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn, Keyframe, useReducedMotion } from 'react-native-reanimated';

import { colors } from '../../constants/colors';
import { motion } from '../../constants/motion';
import { radii, space, tabular, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { selectionHaptic } from '../../lib/haptics';
import MotionPressable from './MotionPressable';

const TOGGLE = 40;
const TOGGLE_RADIUS = 10;

/** ✓ appears: cross-fade 120 ms and a pop 0.8 -> 1; reduced motion keeps the fade only. */
function checkEntering(reduceMotion: boolean) {
    if (reduceMotion) return FadeIn.duration(motion.check.fade);
    return new Keyframe({
        0: { opacity: 0, transform: [{ scale: motion.check.fromScale }] },
        50: { opacity: 1 },
        100: { opacity: 1, transform: [{ scale: 1 }] },
    }).duration(motion.check.spring.duration);
}

/**
 * One service on the salon page (direction C §3.5): name (2 lines), duration, price and a +/✓
 * toggle. The whole row is a checkbox. Chosen: an ink ring around the row and an ink ✓. A service
 * that cannot be combined with the current choice is dimmed, has no toggle, says why, and is not
 * tappable.
 */
export default function ServiceToggleRow({
    name,
    duration,
    price,
    selected,
    onToggle,
    notCombinable = false,
    notCombinableLabel,
    style,
    testID,
}: {
    name: string;
    /** «1 ч 30 мин» (existing formatter). */
    duration?: string | null;
    /** «600–900 сом», «от 2 500 сом» (existing formatter). */
    price?: string | null;
    selected: boolean;
    onToggle: () => void;
    notCombinable?: boolean;
    /** Defaults to «Нельзя совместить с выбранным». */
    notCombinableLabel?: string;
    style?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    const { t } = useLanguage();
    const reduceMotion = useReducedMotion();
    const caption = notCombinable ? (notCombinableLabel ?? t('ui.serviceRow.notCombinable')) : null;
    const label = [name, duration, price, caption].filter(Boolean).join(', ');

    return (
        <MotionPressable
            onPress={() => {
                selectionHaptic();
                onToggle();
            }}
            disabled={notCombinable}
            scale="subtle"
            animateColors
            accessibilityRole="checkbox"
            accessibilityLabel={label}
            accessibilityState={{ checked: selected, disabled: notCombinable }}
            style={[styles.row, selected ? styles.rowSelected : null, style]}
            testID={testID}
        >
            {/* The dim sits on the content: the pressable's own opacity is its press feedback. */}
            <View style={[styles.content, notCombinable ? styles.dimmed : null]} testID={testID ? `${testID}-content` : undefined}>
                <View style={styles.text}>
                    <Text style={styles.name} numberOfLines={2}>{name}</Text>
                    {duration ? <Text style={styles.duration}>{duration}</Text> : null}
                    {caption ? <Text style={styles.duration}>{caption}</Text> : null}
                </View>
                {price ? <Text style={styles.price}>{price}</Text> : null}
                <View style={styles.toggleSlot}>
                    {notCombinable ? null : (
                        <View style={[styles.toggle, selected ? styles.toggleSelected : null]} testID={testID ? `${testID}-toggle` : undefined}>
                            {selected ? (
                                <Animated.View key="check" entering={checkEntering(reduceMotion)}>
                                    <Ionicons name="checkmark" size={20} color={colors.selected.onFill} />
                                </Animated.View>
                            ) : (
                                <Animated.View key="plus" entering={FadeIn.duration(motion.check.fade)}>
                                    <Ionicons name="add" size={20} color={colors.text.primary} />
                                </Animated.View>
                            )}
                        </View>
                    )}
                </View>
            </View>
        </MotionPressable>
    );
}

const styles = StyleSheet.create({
    row: {
        paddingVertical: 10,
        paddingHorizontal: space.md,
        borderRadius: radii.card,
        borderWidth: 1.5,
        borderColor: 'transparent',
        backgroundColor: colors.surface.card,
    },
    rowSelected: { borderColor: colors.selected.border },
    content: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    dimmed: { opacity: 0.5 },
    text: { flex: 1, minWidth: 0, gap: space.xxs },
    name: { ...typeScale.bodyMedium, color: colors.text.primary },
    duration: { ...typeScale.caption, color: colors.text.tertiary },
    price: { ...typeScale.bodyStrong, color: colors.text.primary, ...tabular },
    toggleSlot: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    toggle: {
        width: TOGGLE,
        height: TOGGLE,
        borderRadius: TOGGLE_RADIUS,
        borderWidth: 1,
        borderColor: colors.border.light,
        alignItems: 'center',
        justifyContent: 'center',
    },
    toggleSelected: { backgroundColor: colors.selected.fill, borderColor: colors.selected.fill },
});
