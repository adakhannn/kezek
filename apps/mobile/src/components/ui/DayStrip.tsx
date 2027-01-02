import { useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useReducedMotion, type CSSTransitionProperties } from 'react-native-reanimated';

import { colors } from '../../constants/colors';
import { motion } from '../../constants/motion';
import { FONT_FAMILY, layout, radii, space, tabular, typeScale } from '../../constants/theme';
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
    /**
     * Free starts that day (package S counts, or the live slot count of the chosen day). Shown as a
     * bar; undefined = no bar (counts failed or not asked), null = still loading (skeleton bar).
     */
    count?: number | null;
    /** Full label for screen readers: «Вт, 8 декабря, нет свободного времени». */
    accessibilityLabel: string;
};

const CHIP_WIDTH = 56;
const CHIP_HEIGHT = 72;
const CHIP_GAP = 6;
const BAR_WIDTH = 26;
/** A day with this many free starts fills its bar. */
export const DAY_BAR_FULL_COUNT = 12;

const BAR_GROW: CSSTransitionProperties = {
    transitionProperty: 'width',
    transitionDuration: motion.dayBar.duration,
    transitionTimingFunction: 'ease-out',
};

/** The share of the count bar filled: min(count / 12, 1). */
export function dayBarShare(count: number): number {
    return Math.max(0, Math.min(count / DAY_BAR_FULL_COUNT, 1));
}

/**
 * One scrolling line of day chips — the C `DayRibbon` (direction §3.6): 56 x 72, weekday, the
 * number in tabular digits and a free-time bar (violet on the busy track). No words inside a chip,
 * so nothing truncates in any language; the month goes in a caption above the ribbon (the old
 * per-chip month stays supported until M4). The chosen day fills with ink; a day off or a full day
 * is transparent with a hairline, its number struck through in ink3, and is disabled.
 */
export default function DayStrip({ days, value, onChange, onMore, moreLabel, moreAccessibilityLabel, accessibilityLabel, style, testID }: {
    days: readonly DayStripItem[];
    value: string | null;
    onChange: (key: string) => void;
    /** The last chip that brings more days; absent when there are no more. */
    onMore?: () => void;
    moreLabel?: string;
    moreAccessibilityLabel?: string;
    accessibilityLabel?: string;
    style?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    const reduceMotion = useReducedMotion();
    const scrollRef = useRef<ScrollView>(null);
    const selectedIndex = days.findIndex((day) => day.key === value);

    // Bring the chosen day into view when the strip opens on a later day. The screen often picks the
    // day after the days arrive (the first day with free time), so this waits for a selection and runs
    // once per set of days; later taps leave the scroll position alone.
    const scrolledFor = useRef<string | null>(null);
    // Not their number: days added with «Ещё» leave the scroll position alone.
    const daysKey = days[0]?.key ?? '';
    useEffect(() => {
        if (selectedIndex <= 0 || scrolledFor.current === daysKey) return;
        scrolledFor.current = daysKey;
        const x = Math.max(0, selectedIndex * (CHIP_WIDTH + CHIP_GAP) - CHIP_WIDTH);
        // After layout: a scrollTo before the content is measured is dropped on Android.
        const frame = requestAnimationFrame(() => scrollRef.current?.scrollTo?.({ x, animated: false }));
        return () => cancelAnimationFrame(frame);
    }, [daysKey, selectedIndex]);

    return (
        <ScrollView
            keyboardShouldPersistTaps="handled"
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
                        scale="small"
                        style={[styles.chip, selected ? styles.chipSelected : null, !day.available ? styles.chipUnavailable : null]}
                        testID={testID ? `${testID}-${day.key}` : undefined}
                    >
                        <Text style={[styles.weekday, selected ? styles.weekdaySelected : null]} allowFontScaling={false}>{day.weekday}</Text>
                        <Text
                            style={[styles.day, selected ? styles.onAccent : null, !day.available ? styles.dayUnavailable : null]}
                            allowFontScaling={false}
                        >
                            {day.day}
                        </Text>
                        {day.month ? (
                            <Text style={[styles.month, selected ? styles.onAccent : null]} allowFontScaling={false}>{day.month}</Text>
                        ) : null}
                        {day.available && day.count !== undefined ? (
                            <View
                                style={[styles.barTrack, selected ? styles.barTrackSelected : null, day.count === null ? styles.barLoading : null]}
                                testID={testID ? `${testID}-${day.key}-bar` : undefined}
                            >
                                {day.count !== null ? (
                                    <Animated.View
                                        style={[
                                            styles.barFill,
                                            reduceMotion ? null : BAR_GROW,
                                            selected ? styles.barFillSelected : null,
                                            { width: `${dayBarShare(day.count) * 100}%` },
                                        ]}
                                        testID={testID ? `${testID}-${day.key}-bar-fill` : undefined}
                                    />
                                ) : null}
                            </View>
                        ) : null}
                    </MotionPressable>
                );
            })}
            {onMore ? (
                <MotionPressable
                    onPress={onMore}
                    accessibilityRole="button"
                    accessibilityLabel={moreAccessibilityLabel}
                    scale="small"
                    style={[styles.chip, styles.more]}
                    testID={testID ? `${testID}-more` : undefined}
                >
                    <Text style={styles.moreText} allowFontScaling={false}>{moreLabel}</Text>
                </MotionPressable>
            ) : null}
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    bleed: { marginHorizontal: -layout.gutter, flexGrow: 0 },
    row: { paddingHorizontal: layout.gutter, gap: CHIP_GAP },
    chip: {
        width: CHIP_WIDTH,
        minHeight: CHIP_HEIGHT,
        borderRadius: radii.card,
        backgroundColor: colors.surface.card,
        borderWidth: 1,
        borderColor: colors.surface.card,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
        paddingVertical: space.xs,
    },
    chipSelected: { backgroundColor: colors.selected.fill, borderColor: colors.selected.border },
    more: { backgroundColor: 'transparent', borderColor: colors.border.light },
    moreText: { ...typeScale.label, color: colors.text.primary },
    chipUnavailable: { backgroundColor: 'transparent', borderColor: colors.border.subtle },
    weekday: { ...typeScale.label, color: colors.text.secondary },
    day: { fontFamily: FONT_FAMILY, fontSize: 19, lineHeight: 24, fontWeight: '600', color: colors.text.primary, ...tabular },
    dayUnavailable: { color: colors.text.tertiary, fontWeight: '500', textDecorationLine: 'line-through' },
    month: { fontFamily: FONT_FAMILY, fontSize: 11, lineHeight: 14, fontWeight: '500', color: colors.text.secondary },
    onAccent: { color: colors.selected.onFill },
    weekdaySelected: { color: colors.selected.onFill, opacity: 0.7 },
    barTrack: { width: BAR_WIDTH, height: 4, borderRadius: 2, marginTop: 4, overflow: 'hidden', backgroundColor: colors.availability.busy },
    barTrackSelected: { backgroundColor: colors.selected.track },
    barLoading: { backgroundColor: colors.fill.skeleton },
    barFill: { height: 4, borderRadius: 2, backgroundColor: colors.availability.free },
    barFillSelected: { backgroundColor: colors.selected.onFill },
});
