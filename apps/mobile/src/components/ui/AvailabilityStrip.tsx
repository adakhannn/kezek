import { useState } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn, Keyframe, useReducedMotion, type CSSTransitionProperties } from 'react-native-reanimated';

import { colors } from '../../constants/colors';
import { motion, reEasing } from '../../constants/motion';
import { typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import {
    STRIP_AXIS_MIN_WIDTH,
    STRIP_CELL_MIN,
    formatFreeRanges,
    freeRanges,
    nowTickFraction,
    stripAxisHours,
    stripStagger,
} from './availabilityStripModel';

const SIZES = {
    small: { height: 10, gap: 2, radius: 2, busy: 4 },
    big: { height: 28, gap: 3, radius: 4, busy: 6 },
} as const;

/** The now tick reaches this far above and below the bar. */
const TICK_OVERHANG = 3;

const COLOR_FADE: CSSTransitionProperties = {
    transitionProperty: 'backgroundColor',
    transitionDuration: motion.select.duration,
};

function cellEntering(index: number, stagger: number) {
    return new Keyframe({
        0: { transform: [{ scaleX: 0 }] },
        100: { transform: [{ scaleX: 1 }], easing: reEasing.strip },
    })
        .duration(motion.strip.cellDuration)
        .delay(Math.round(index * stagger));
}

/**
 * The day's rhythm of one branch (direction C §3.3): 30-minute cells across its working window.
 * A free cell is a tall violet bar, a busy or past cell a thin line — the height carries the
 * meaning, not only the colour. Today an orange tick marks now. The axis («9 12 15 18 21») hides on
 * rows narrower than 280 dp.
 *
 * Accessibility: by default the strip is one text element read as its text alternative
 * («Свободно 14:00–16:00, 17:00–19:00»). Inside a row pass `decorative` — the row's label already
 * says it. On the salon page pass `showText` to print the same text under the strip.
 *
 * Motion: with `animateOnMount` the cells fill from the left (320 ms each, staggered, ≤ 600 ms) and
 * the tick fades in after them; only on mount, so a data refresh just cross-fades colours. Reduced
 * motion: the strip fades in already filled.
 */
export default function AvailabilityStrip({
    windowStart,
    cells,
    now,
    size = 'small',
    showText = false,
    decorative = false,
    animateOnMount = false,
    accessibilityLabel,
    style,
    testID,
}: {
    /** Minutes since midnight (business time zone) of the first cell; whole hours. */
    windowStart: number;
    /** One entry per 30 minutes: true when an appointment can start in that cell. */
    cells: readonly boolean[];
    /** Now in minutes since midnight — pass it for today only. */
    now?: number | null;
    size?: 'small' | 'big';
    showText?: boolean;
    decorative?: boolean;
    animateOnMount?: boolean;
    accessibilityLabel?: string;
    style?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    const { t } = useLanguage();
    const reduceMotion = useReducedMotion();
    const [width, setWidth] = useState<number | null>(null);
    const dims = SIZES[size];
    const text = accessibilityLabel ?? formatFreeRanges(freeRanges(windowStart, cells), t);
    const tick = nowTickFraction(windowStart, cells.length, now);
    const length = cells.length * STRIP_CELL_MIN;
    const hours = stripAxisHours(windowStart, cells.length);
    const showAxis = width === null || width >= STRIP_AXIS_MIN_WIDTH;
    const animateCells = animateOnMount && !reduceMotion;
    const stagger = stripStagger(cells.length);
    const fillEnd = Math.round((cells.length - 1) * stagger) + motion.strip.cellDuration;

    return (
        <Animated.View
            entering={animateOnMount && reduceMotion ? FadeIn.duration(motion.strip.reducedFade) : undefined}
            style={style}
            onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
            accessible={!decorative}
            accessibilityRole={decorative ? undefined : 'text'}
            accessibilityLabel={decorative ? undefined : text}
            accessibilityElementsHidden={decorative}
            importantForAccessibility={decorative ? 'no-hide-descendants' : 'yes'}
            testID={testID}
        >
            <View style={[styles.bar, { height: dims.height, gap: dims.gap }]}>
                {cells.map((free, index) => (
                    <Animated.View
                        key={index}
                        entering={animateCells ? cellEntering(index, stagger) : undefined}
                        style={[
                            styles.cell,
                            COLOR_FADE,
                            free
                                ? { height: dims.height, borderRadius: dims.radius, backgroundColor: colors.availability.free }
                                : { height: dims.busy, borderRadius: dims.busy / 2, backgroundColor: colors.availability.busy },
                        ]}
                        testID={testID ? `${testID}-cell-${index}-${free ? 'free' : 'busy'}` : undefined}
                    />
                ))}
                {tick !== null ? (
                    <Animated.View
                        entering={animateCells ? FadeIn.duration(motion.strip.tickFade).delay(fillEnd) : undefined}
                        style={[styles.tick, { left: `${tick * 100}%` }]}
                        testID={testID ? `${testID}-now` : undefined}
                    />
                ) : null}
            </View>
            {showAxis ? (
                <View style={styles.axis} testID={testID ? `${testID}-axis` : undefined}>
                    {hours.map((hour, index) => {
                        const at = length > 0 ? ((hour * 60 - windowStart) / length) * 100 : 0;
                        const edge = index === 0 ? 'start' : index === hours.length - 1 ? 'end' : 'middle';
                        const align = edge === 'start' ? 'flex-start' : edge === 'end' ? 'flex-end' : 'center';
                        const textAlign = edge === 'start' ? 'left' : edge === 'end' ? 'right' : 'center';
                        return (
                            <View key={hour} style={[styles.axisMark, { left: `${at}%`, alignItems: align }]}>
                                <Text style={[styles.axisText, { textAlign }]} numberOfLines={1}>{hour}</Text>
                            </View>
                        );
                    })}
                </View>
            ) : null}
            {showText ? <Text style={styles.text}>{text}</Text> : null}
        </Animated.View>
    );
}

const styles = StyleSheet.create({
    bar: { flexDirection: 'row', alignItems: 'center' },
    cell: { flex: 1, transformOrigin: 'left' },
    tick: {
        position: 'absolute',
        top: -TICK_OVERHANG,
        bottom: -TICK_OVERHANG,
        width: 2,
        marginLeft: -1,
        borderRadius: 1,
        backgroundColor: colors.availability.now,
    },
    axis: { height: 14, marginTop: 4 },
    axisMark: { position: 'absolute', top: 0, width: 0, overflow: 'visible' },
    axisText: { ...typeScale.micro, color: colors.text.tertiary, width: 24 },
    text: { ...typeScale.body, color: colors.text.primary, marginTop: 8 },
});
