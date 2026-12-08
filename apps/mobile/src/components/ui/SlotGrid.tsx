import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { radii, space, tabular, typeScale } from '../../constants/theme';
import { selectionHaptic } from '../../lib/haptics';
import MotionPressable from './MotionPressable';

/** `caption`: a second line under the time (the master's name when any master is offered). */
export type SlotGridItem = { key: string; label: string; caption?: string | null; accessibilityLabel?: string };
export type SlotGridGroup = { key: string; label: string; slots: readonly SlotGridItem[] };

/** Width of the part-of-day label column in the `rows` layout. */
const LABEL_COLUMN = 86;
const GAP = 6;

/**
 * Free times grouped by part of day (only non-empty groups are passed) — direction C §3.6. A slot
 * is 44 dp, radius 8, violet text on the free-soft fill (violet = free time); the chosen one fills
 * with ink. `stacked` (default) puts each group label above its grid; `rows` puts it in an 86 dp
 * column on the left with hairlines between groups (the C time step). Digits are tabular.
 */
export default function SlotGrid({ groups, value, onChange, columns = 4, layout = 'stacked', style, testID }: {
    groups: readonly SlotGridGroup[];
    value: string | null;
    onChange: (key: string) => void;
    columns?: number;
    layout?: 'stacked' | 'rows';
    style?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    const basis = `${100 / columns}%` as const;
    const rows = layout === 'rows';
    return (
        <View style={[rows ? null : styles.groups, style]} testID={testID}>
            {groups.map((group, groupIndex) => (
                <View
                    key={group.key}
                    style={rows ? [styles.groupRow, groupIndex > 0 ? styles.groupRowDivider : null] : styles.group}
                >
                    <Text style={[styles.groupLabel, rows ? styles.groupLabelSide : null]} accessibilityRole="header">{group.label}</Text>
                    <View style={[styles.grid, rows ? styles.gridSide : null]} accessibilityRole="radiogroup" accessibilityLabel={group.label}>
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
                                        scale="small"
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
    groupRow: { flexDirection: 'row', paddingVertical: 10 },
    groupRowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border.subtle },
    groupLabel: { ...typeScale.caption, fontWeight: '500', color: colors.text.tertiary },
    groupLabelSide: { width: LABEL_COLUMN, paddingTop: space.md, paddingRight: space.sm },
    grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -GAP / 2 },
    gridSide: { flex: 1 },
    cell: { paddingHorizontal: GAP / 2, paddingBottom: GAP },
    slot: {
        minHeight: MIN_TOUCH_TARGET,
        borderRadius: radii.chip,
        backgroundColor: colors.availability.freeSoft,
        borderWidth: 1,
        borderColor: colors.availability.freeSoft,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: space.xs,
    },
    slotSelected: { backgroundColor: colors.selected.fill, borderColor: colors.selected.border },
    slotText: { ...typeScale.bodyStrong, lineHeight: 20, color: colors.availability.free, ...tabular },
    caption: { ...typeScale.label, fontWeight: '400', color: colors.text.secondary, maxWidth: '100%' },
    slotTextSelected: { color: colors.selected.onFill },
});
