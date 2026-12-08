import { useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';

import { colors } from '../../constants/colors';
import { FONT_FAMILY, layout, radii, space, tabular } from '../../constants/theme';
import { selectionHaptic } from '../../lib/haptics';
import MotionPressable from './MotionPressable';

export type DayStripItem = {
    /** The day as YYYY-MM-DD. */
    key: string;
    /** Short weekday: «Пн». */
    weekday: string;
    /** Day of the month: «7». */
    day: string;
    /** Short month under the number — only on the first chip and on the 1st of a month: «дек.». */
    month?: string;
    available: boolean;
    /** Full label for screen readers: «Вт, 8 декабря, нет свободного времени». */
    accessibilityLabel: string;
};

const CHIP_WIDTH = 56;
const CHIP_HEIGHT = 64;

/**
 * One scrolling line of day chips (56 x 64). No words inside a chip, so nothing truncates in any
 * language: weekday, number, and the month only where it changes. The chosen day fills with the
 * accent; a day without free time is disabled and shows its number struck through in tertiary.
 */
export default function DayStrip({ days, value, onChange, accessibilityLabel, style, testID }: {
    days: readonly DayStripItem[];
    value: string | null;
    onChange: (key: string) => void;
    accessibilityLabel?: string;
    style?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    const scrollRef = useRef<ScrollView>(null);
    const selectedIndex = days.findIndex((day) => day.key === value);

    // Bring the chosen day into view when the strip opens on a later day. The screen often picks the
    // day after the days arrive (the first day with free time), so this waits for a selection and runs
    // once per set of days; later taps leave the scroll position alone.
    const scrolledFor = useRef<string | null>(null);
    const daysKey = `${days[0]?.key ?? ''}:${days.length}`;
    useEffect(() => {
        if (selectedIndex <= 0 || scrolledFor.current === daysKey) return;
        scrolledFor.current = daysKey;
        const x = Math.max(0, selectedIndex * (CHIP_WIDTH + space.sm) - CHIP_WIDTH);
        // After layout: a scrollTo before the content is measured is dropped on Android.
        const frame = requestAnimationFrame(() => scrollRef.current?.scrollTo?.({ x, animated: false }));
        return () => cancelAnimationFrame(frame);
    }, [daysKey, selectedIndex]);

    return (
        <ScrollView
            ref={scrollRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            style={[styles.bleed, style]}
            contentContainerStyle={styles.row}
            accessibilityRole="radiogroup"
            accessibilityLabel={accessibilityLabel}
            testID={testID}
        >
            {days.map((day) => {
                const selected = day.key === value;
                return (
                    <MotionPressable
                        key={day.key}
                        onPress={() => {
                            selectionHaptic();
                            onChange(day.key);
                        }}
                        disabled={!day.available}
                        animateColors
                        accessibilityRole="radio"
                        accessibilityLabel={day.accessibilityLabel}
                        accessibilityState={{ selected, checked: selected, disabled: !day.available }}
                        style={[styles.chip, selected ? styles.chipSelected : null]}
                        testID={testID ? `${testID}-${day.key}` : undefined}
                    >
                        <Text style={[styles.weekday, selected ? styles.onAccent : null]} allowFontScaling={false}>{day.weekday}</Text>
                        <Text
                            style={[styles.day, selected ? styles.onAccent : null, !day.available ? styles.dayUnavailable : null]}
                            allowFontScaling={false}
                        >
                            {day.day}
                        </Text>
                        {day.month ? (
                            <Text style={[styles.month, selected ? styles.onAccent : null]} allowFontScaling={false}>{day.month}</Text>
                        ) : null}
                    </MotionPressable>
                );
            })}
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    bleed: { marginHorizontal: -layout.gutter, flexGrow: 0 },
    row: { paddingHorizontal: layout.gutter, gap: space.sm },
    chip: {
        width: CHIP_WIDTH,
        minHeight: CHIP_HEIGHT,
        borderRadius: radii.md,
        backgroundColor: colors.surface.card,
        borderWidth: 1,
        borderColor: colors.border.subtle,
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: space.xs,
    },
    chipSelected: { backgroundColor: colors.accent.fill, borderColor: colors.accent.fill },
    weekday: { fontFamily: FONT_FAMILY, fontSize: 12, lineHeight: 16, fontWeight: '500', color: colors.text.secondary },
    day: { fontFamily: FONT_FAMILY, fontSize: 18, lineHeight: 22, fontWeight: '700', color: colors.text.primary, ...tabular },
    dayUnavailable: { color: colors.text.tertiary, fontWeight: '500', textDecorationLine: 'line-through' },
    month: { fontFamily: FONT_FAMILY, fontSize: 11, lineHeight: 14, fontWeight: '500', color: colors.text.secondary },
    onAccent: { color: colors.accent.onFill },
});
