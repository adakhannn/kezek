import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { FONT_FAMILY, radii, space, tabular, typeScale } from '../../constants/theme';
import { selectionHaptic } from '../../lib/haptics';
import MotionPressable from './MotionPressable';

/** `caption`: a second line under the time (the master's name when any master is offered). */
export type SlotGridItem = { key: string; label: string; caption?: string | null; accessibilityLabel?: string };
export type SlotGridGroup = { key: string; label: string; slots: readonly SlotGridItem[] };

/**
 * Free times grouped by part of day (only non-empty groups are passed). Slots are 44 dp high,
 * `columns` per row, with monospaced digits; the chosen one fills with the accent.
 */
export default function SlotGrid({ groups, value, onChange, columns = 4, style, testID }: {
    groups: readonly SlotGridGroup[];
    value: string | null;
    onChange: (key: string) => void;
    columns?: number;
    style?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    const basis = `${100 / columns}%` as const;
    return (
        <View style={[styles.groups, style]} testID={testID}>
            {groups.map((group) => (
                <View key={group.key} style={styles.group}>
                    <Text style={styles.groupLabel} accessibilityRole="header">{group.label}</Text>
                    <View style={styles.grid} accessibilityRole="radiogroup" accessibilityLabel={group.label}>
                        {group.slots.map((slot) => {
                            const selected = slot.key === value;
                            return (
                                <View key={slot.key} style={[styles.cell, { flexBasis: basis, maxWidth: basis }]}>
                                    <MotionPressable
                                        onPress={() => {
                                            selectionHaptic();
                                            onChange(slot.key);
                                        }}
                                        animateColors
                                        accessibilityRole="radio"
                                        accessibilityLabel={slot.accessibilityLabel ?? slot.label}
                                        accessibilityState={{ selected, checked: selected }}
                                        style={[styles.slot, selected ? styles.slotSelected : null]}
                                        testID={testID ? `${testID}-${slot.key}` : undefined}
                                    >
                                        <Text style={[styles.slotText, selected ? styles.slotTextSelected : null]} numberOfLines={1}>
                                            {slot.label}
                                        </Text>
                                        {slot.caption ? (
                                            <Text style={[styles.caption, selected ? styles.slotTextSelected : null]} numberOfLines={1}>
                                                {slot.caption}
                                            </Text>
                                        ) : null}
                                    </MotionPressable>
                                </View>
                            );
                        })}
                    </View>
                </View>
            ))}
        </View>
    );
}

const styles = StyleSheet.create({
    groups: { gap: space.xl },
    group: { gap: space.sm },
    groupLabel: { ...typeScale.caption, color: colors.text.secondary },
    grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -space.xs },
    cell: { paddingHorizontal: space.xs, paddingBottom: space.sm },
    slot: {
        minHeight: MIN_TOUCH_TARGET,
        borderRadius: radii.md,
        backgroundColor: colors.surface.card,
        borderWidth: 1,
        borderColor: colors.border.subtle,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: space.xs,
    },
    slotSelected: { backgroundColor: colors.accent.fill, borderColor: colors.accent.fill },
    slotText: { fontFamily: FONT_FAMILY, fontSize: 15, lineHeight: 20, fontWeight: '500', color: colors.text.primary, ...tabular },
    caption: { fontFamily: FONT_FAMILY, fontSize: 12, lineHeight: 16, fontWeight: '400', color: colors.text.secondary, maxWidth: '100%' },
    slotTextSelected: { color: colors.accent.onFill, fontWeight: '700' },
});
