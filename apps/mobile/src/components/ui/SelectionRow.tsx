import type { ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Switch, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useReducedMotion } from 'react-native-reanimated';

import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { selectionHaptic } from '../../lib/haptics';
import MotionPressable from './MotionPressable';
import { selectCheckAnimation } from './motionPresets';

type BaseProps = {
    label: string;
    /** One muted line under the label. */
    hint?: string;
    disabled?: boolean;
    style?: StyleProp<ViewStyle>;
    testID?: string;
};

/** A checkbox with its label: the whole row toggles. Several in a list = multi-select. */
export function CheckboxRow({ label, accessibilityLabel, hint, checked, onChange, disabled, leading, style, testID }: BaseProps & {
    checked: boolean;
    onChange: (checked: boolean) => void;
    /** What a tick means when the label alone does not say it («Понедельник: Рабочий день»). */
    accessibilityLabel?: string;
    /** An element between the box and the label (an Avatar of a master). */
    leading?: ReactNode;
}) {
    return (
        <Pressable
            onPress={() => {
                selectionHaptic();
                onChange(!checked);
            }}
            disabled={disabled}
            accessibilityRole="checkbox"
            accessibilityLabel={accessibilityLabel ?? label}
            accessibilityHint={hint}
            accessibilityState={{ checked, disabled: !!disabled }}
            style={({ pressed }) => [styles.row, pressed ? styles.pressed : null, disabled ? styles.disabled : null, style]}
            testID={testID}
        >
            <View style={[styles.box, checked ? styles.boxChecked : null]}>
                {checked ? <Ionicons name="checkmark" size={16} color={colors.accent.onFill} /> : null}
            </View>
            {leading}
            <View style={styles.tickText}>
                <Text style={styles.label}>{label}</Text>
                {hint ? <Text style={styles.hint}>{hint}</Text> : null}
            </View>
        </Pressable>
    );
}

/** One option of a single choice: a radio with its label. */
export function RadioRow({ label, hint, selected, onSelect, disabled, style, testID }: BaseProps & {
    selected: boolean;
    onSelect: () => void;
}) {
    return (
        <Pressable
            onPress={() => {
                selectionHaptic();
                onSelect();
            }}
            disabled={disabled}
            accessibilityRole="radio"
            accessibilityLabel={label}
            accessibilityHint={hint}
            accessibilityState={{ checked: selected, selected, disabled: !!disabled }}
            style={({ pressed }) => [styles.row, pressed ? styles.pressed : null, disabled ? styles.disabled : null, style]}
            testID={testID}
        >
            <View style={[styles.radio, selected ? styles.radioSelected : null]}>
                {selected ? <Ionicons name="checkmark" size={14} color={colors.accent.onFill} /> : null}
            </View>
            <View style={styles.text}>
                <Text style={styles.label}>{label}</Text>
                {hint ? <Text style={styles.hint}>{hint}</Text> : null}
            </View>
        </Pressable>
    );
}

/** A setting that is on or off, with its label: the whole row toggles. */
export function SwitchRow({ label, hint, value, onChange, disabled, style, testID }: BaseProps & {
    value: boolean;
    onChange: (value: boolean) => void;
}) {
    return (
        <Pressable
            onPress={() => onChange(!value)}
            disabled={disabled}
            accessibilityRole="switch"
            accessibilityLabel={label}
            accessibilityHint={hint}
            accessibilityState={{ checked: value, disabled: !!disabled }}
            style={({ pressed }) => [styles.row, pressed ? styles.pressed : null, disabled ? styles.disabled : null, style]}
            testID={testID}
        >
            <View style={styles.text}>
                <Text style={styles.label}>{label}</Text>
                {hint ? <Text style={styles.hint}>{hint}</Text> : null}
            </View>
            <Switch
                value={value}
                onValueChange={onChange}
                disabled={disabled}
                trackColor={{ true: colors.switch.trackOn, false: colors.switch.trackOff }}
                thumbColor={value ? colors.switch.thumbOn : colors.switch.thumbOff}
                accessibilityElementsHidden
                importantForAccessibility="no"
            />
        </Pressable>
    );
}

/**
 * A choice in a list of cards (branch, master, service): leading content, a title, up to two meta
 * lines and the state on the right — a check when chosen (single) or a checkbox (multi). The
 * chosen card fills with the selected tint and an accent border; colours fade over 160 ms, the
 * check pops in, and a selection tick plays.
 */
export function OptionRow({ title, meta, detail, leading, trailing, selected, onPress, multiple = false, disabled, accessibilityLabel, accessibilityHint, style, testID }: {
    title: string;
    /** A muted line under the title (duration, address). */
    meta?: string;
    /** A second muted line (a price, a rating) shown right-aligned with the state. */
    detail?: string;
    leading?: ReactNode;
    /** Replaces the default check / checkbox (rarely needed). */
    trailing?: ReactNode;
    selected: boolean;
    onPress: () => void;
    multiple?: boolean;
    disabled?: boolean;
    accessibilityLabel?: string;
    accessibilityHint?: string;
    style?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    const reduceMotion = useReducedMotion();
    return (
        <MotionPressable
            onPress={() => {
                selectionHaptic();
                onPress();
            }}
            disabled={disabled}
            animateColors
            accessibilityRole={multiple ? 'checkbox' : 'radio'}
            accessibilityLabel={accessibilityLabel ?? [title, meta, detail].filter(Boolean).join(', ')}
            accessibilityHint={accessibilityHint}
            accessibilityState={multiple ? { checked: selected, disabled: !!disabled } : { selected, checked: selected, disabled: !!disabled }}
            style={[styles.option, selected ? styles.optionSelected : null, disabled ? styles.disabled : null, style]}
            testID={testID}
        >
            {leading}
            <View style={styles.text}>
                <Text style={styles.optionTitle} numberOfLines={2}>{title}</Text>
                {meta ? <Text style={styles.hint} numberOfLines={2}>{meta}</Text> : null}
            </View>
            {detail ? <Text style={styles.optionDetail}>{detail}</Text> : null}
            {trailing ?? (multiple ? (
                <View style={[styles.box, selected ? styles.boxChecked : null]}>
                    {selected ? <Ionicons name="checkmark" size={16} color={colors.accent.onFill} /> : null}
                </View>
            ) : (
                <View style={styles.optionCheck}>
                    {selected ? (
                        <Animated.View entering={selectCheckAnimation(reduceMotion)}>
                            <Ionicons name="checkmark-circle" size={24} color={colors.accent.text} />
                        </Animated.View>
                    ) : null}
                </View>
            ))}
        </MotionPressable>
    );
}

const styles = StyleSheet.create({
    option: {
        minHeight: MIN_TOUCH_TARGET + 12,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: space.lg,
        paddingVertical: space.md,
        borderRadius: radii.card,
        borderWidth: 1.5,
        borderColor: 'transparent',
        backgroundColor: colors.surface.card,
    },
    // Direction C: a chosen row keeps its surface and gets an ink ring (1.5 dp) and an ink check.
    optionSelected: { borderWidth: 1.5, borderColor: colors.selected.border },
    optionTitle: { ...typeScale.bodyStrong, color: colors.text.primary },
    optionDetail: { ...typeScale.callout, color: colors.text.primary, fontVariant: ['tabular-nums'] },
    optionCheck: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
    row: {
        minHeight: MIN_TOUCH_TARGET + 4,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space.sm,
    },
    pressed: { opacity: colors.interactive.pressedOpacity },
    disabled: { opacity: colors.interactive.disabledOpacity },
    text: { flex: 1, gap: space.xxs },
    // Its own width counts: a row beside something else goes to the next line before a word of the label breaks.
    tickText: { flexGrow: 1, flexShrink: 1, gap: space.xxs },
    label: { ...typeScale.body, color: colors.text.primary },
    hint: { ...typeScale.caption, color: colors.text.secondary },
    box: {
        width: 22,
        height: 22,
        borderRadius: radii.xs,
        borderWidth: 2,
        borderColor: colors.border.strong,
        alignItems: 'center',
        justifyContent: 'center',
    },
    boxChecked: { backgroundColor: colors.accent.fill, borderColor: colors.accent.fill },
    radio: {
        width: 22,
        height: 22,
        borderRadius: 11,
        borderWidth: 2,
        borderColor: colors.border.strong,
        alignItems: 'center',
        justifyContent: 'center',
    },
    radioSelected: { borderColor: colors.accent.fill, backgroundColor: colors.accent.fill },
});
