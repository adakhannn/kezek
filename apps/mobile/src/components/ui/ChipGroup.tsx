import { Ionicons } from '@expo/vector-icons';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';

import Animated, { useReducedMotion } from 'react-native-reanimated';

import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { FONT_FAMILY, layout, radii, space } from '../../constants/theme';
import { selectionHaptic } from '../../lib/haptics';
import MotionPressable from './MotionPressable';
import { selectCheckAnimation } from './motionPresets';

export type ChipItem<T extends string> = { key: T; label: string; count?: number };

type CommonProps<T extends string> = {
    options: readonly ChipItem<T>[];
    accessibilityLabel?: string;
    disabled?: boolean;
    /** wrap: rows under each other (a short fixed set in a form); scroll (default): one line. */
    layout?: 'scroll' | 'wrap';
    style?: StyleProp<ViewStyle>;
    testID?: string;
};

type SingleProps<T extends string> = CommonProps<T> & {
    multiple?: false;
    value: T | null;
    onChange: (value: T) => void;
};

type MultiProps<T extends string> = CommonProps<T> & {
    multiple: true;
    value: readonly T[];
    onChange: (value: T[]) => void;
};

/**
 * Filters and small choices as chips. One line that scrolls sideways (bleeding to the screen
 * edges) so chips never wrap into ragged rows; the selected chip is filled with the accent and
 * carries a check mark (`select` motion: 160 ms colour, the check pops in, a selection tick).
 */
export default function ChipGroup<T extends string>(props: SingleProps<T> | MultiProps<T>) {
    const { options, accessibilityLabel, disabled, style, testID } = props;
    const { width } = useWindowDimensions();
    const reduceMotion = useReducedMotion();
    // A chip is never wider than the visible row: a long label (a service with its duration)
    // wraps to a second line instead of being cut at the screen edge.
    const chipMaxWidth = props.layout === 'wrap' ? '100%' : Math.max(120, width - 2 * layout.gutter);
    const isSelected = (key: T) => props.multiple ? props.value.includes(key) : props.value === key;
    const toggle = (key: T) => {
        selectionHaptic();
        if (props.multiple) {
            const next = props.value.includes(key) ? props.value.filter((v) => v !== key) : [...props.value, key];
            props.onChange(next);
        } else {
            props.onChange(key);
        }
    };

    const chips = options.map((option) => {
        const selected = isSelected(option.key);
        return (
            <MotionPressable
                key={option.key}
                onPress={() => toggle(option.key)}
                animateColors
                disabled={disabled}
                accessibilityRole={props.multiple ? 'checkbox' : 'radio'}
                accessibilityState={props.multiple ? { checked: selected, disabled: !!disabled } : { selected, checked: selected, disabled: !!disabled }}
                accessibilityLabel={option.count != null ? `${option.label}, ${option.count}` : option.label}
                style={[
                    styles.chip,
                    { maxWidth: chipMaxWidth },
                    selected ? styles.chipSelected : null,
                    disabled ? styles.disabled : null,
                ]}
                testID={testID ? `${testID}-${option.key}` : undefined}
            >
                {selected ? (
                    <Animated.View entering={selectCheckAnimation(reduceMotion)}>
                        <Ionicons name="checkmark" size={16} color={colors.selected.onFill} />
                    </Animated.View>
                ) : null}
                <Text style={[styles.text, selected ? styles.textSelected : null]} numberOfLines={2}>{option.label}</Text>
                {option.count != null ? (
                    <View style={[styles.count, selected ? styles.countSelected : null]}>
                        <Text style={[styles.countText, selected ? styles.textSelected : null]}>{option.count}</Text>
                    </View>
                ) : null}
            </MotionPressable>
        );
    });

    if (props.layout === 'wrap') {
        return (
            <View style={[styles.wrap, style]} accessibilityRole={props.multiple ? undefined : 'radiogroup'} accessibilityLabel={accessibilityLabel} testID={testID}>
                {chips}
            </View>
        );
    }
    return (
        <ScrollView
            keyboardShouldPersistTaps="handled"
            horizontal
            showsHorizontalScrollIndicator={false}
            style={[styles.bleed, style]}
            contentContainerStyle={styles.row}
            accessibilityRole={props.multiple ? undefined : 'radiogroup'}
            accessibilityLabel={accessibilityLabel}
            testID={testID}
        >
            {chips}
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    bleed: { marginHorizontal: -layout.gutter, flexGrow: 0 },
    row: { paddingHorizontal: layout.gutter, gap: space.sm },
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    chip: {
        minHeight: MIN_TOUCH_TARGET,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.xs,
        paddingHorizontal: space.lg,
        paddingVertical: space.xs,
        borderRadius: radii.chip,
        borderWidth: 1,
        borderColor: colors.border.subtle,
        backgroundColor: colors.surface.card,
    },
    chipSelected: { backgroundColor: colors.selected.fill, borderColor: colors.selected.border },
    disabled: { opacity: colors.interactive.disabledOpacity },
    text: { fontFamily: FONT_FAMILY, fontSize: 14, fontWeight: '500', color: colors.text.secondary, flexShrink: 1 },
    textSelected: { color: colors.selected.onFill, fontWeight: '600' },
    count: { minWidth: 20, paddingHorizontal: 6, borderRadius: radii.pill, backgroundColor: colors.fill.track, alignItems: 'center' },
    countSelected: { backgroundColor: colors.fill.onAccent },
    countText: { fontFamily: FONT_FAMILY, fontSize: 12, lineHeight: 18, fontWeight: '600', color: colors.text.secondary },
});
