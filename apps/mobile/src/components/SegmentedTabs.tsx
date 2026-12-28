import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { MIN_TOUCH_TARGET } from '../constants/accessibility';
import { colors } from '../constants/colors';
import { layout, radii, space, typeScale } from '../constants/theme';

type Tab<T extends string> = { key: T; label: string };

type Props<T extends string> = {
    tabs: readonly Tab<T>[];
    /** null: no tab is selected yet (a choice the user has not made). */
    value: T | null;
    onChange: (value: T) => void;
    testID?: string;
    /**
     * Scroll sideways instead of sharing the width. Defaults to true for more than three tabs;
     * labels never wrap, so keep them to one or two short words.
     */
    scrollable?: boolean;
    /** A small inline control (36 high, content width, 44 touch target via hitSlop): the side of a business page. */
    compact?: boolean;
    /** The audience switch only (W-001): the track's fill and the 3:1 boundary of the track and the chosen segment. */
    tint?: { tint: string; edge: string } | null;
};

/** Segment padding inside the track; with it a 38 dp segment is a 44 dp control and touch target. */
const TRACK_PADDING = 3;
const SEGMENT_HEIGHT = MIN_TOUCH_TARGET - TRACK_PADDING * 2;
/** Three equal segments of a phone hold about ten letters; past that the segments share the width by the length of their labels. */
const LONG_LABEL = 10;

/**
 * Two to four mutually exclusive views of one screen (upcoming / past, today / upcoming).
 * Direction C segmented look (§3.2): a surface track with a hairline, the chosen segment lifts to
 * the canvas with a hairline-strong ring and ink text. Selection changes colour only — no sliding.
 */
export default function SegmentedTabs<T extends string>({ tabs, value, onChange, testID, scrollable, compact = false, tint = null }: Props<T>) {
    const scroll = !compact && (scrollable ?? tabs.length > 3);
    const uneven = !compact && !scroll && tabs.length > 2 && tabs.some((tab) => tab.label.length > LONG_LABEL);
    const items = tabs.map((tab) => {
        const selected = tab.key === value;
        return (
            <Pressable
                key={tab.key}
                onPress={() => onChange(tab.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                accessibilityLabel={tab.label}
                hitSlop={compact ? { top: 4, bottom: 4 } : { top: TRACK_PADDING, bottom: TRACK_PADDING }}
                style={[styles.tab, compact ? styles.tabCompact : scroll ? styles.tabScroll : styles.tabFill, uneven ? { flex: tab.label.length + 3, paddingHorizontal: space.sm } : null, selected ? styles.tabSelected : null, selected && tint ? { borderColor: tint.edge } : null]}
                testID={testID ? `${testID}-${tab.key}` : undefined}
            >
                <Text
                    style={[styles.label, compact ? styles.labelCompact : null, selected ? styles.labelSelected : null]}
                    numberOfLines={1}
                    adjustsFontSizeToFit={!scroll && !compact}
                    minimumFontScale={0.8}
                >
                    {tab.label}
                </Text>
            </Pressable>
        );
    });

    if (scroll) {
        return (
            <ScrollView
                keyboardShouldPersistTaps="handled"
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.scrollBleed}
                contentContainerStyle={styles.scrollContent}
                accessibilityRole="tablist"
                testID={testID}
            >
                <View style={styles.wrap}>{items}</View>
            </ScrollView>
        );
    }
    return (
        <View
            style={[
                styles.wrap,
                compact ? styles.wrapCompact : styles.wrapSpaced,
                tint ? { backgroundColor: tint.tint, borderColor: tint.edge } : null,
            ]}
            accessibilityRole="tablist"
            testID={testID}
        >
            {items}
        </View>
    );
}

const styles = StyleSheet.create({
    wrap: {
        flexDirection: 'row',
        padding: TRACK_PADDING - 1,
        gap: 0,
        borderRadius: radii.card,
        borderWidth: 1,
        borderColor: colors.border.subtle,
        backgroundColor: colors.surface.card,
    },
    wrapSpaced: { marginBottom: space.lg },
    // Three segments with a large font may be wider than a small phone: they shrink instead of leaving the screen.
    wrapCompact: { alignSelf: 'flex-start', maxWidth: '100%', padding: 1, borderRadius: radii.chip },
    scrollBleed: { flexGrow: 0, marginHorizontal: -layout.gutter, marginBottom: space.lg },
    scrollContent: { paddingHorizontal: layout.gutter },
    tab: {
        minHeight: SEGMENT_HEIGHT,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: radii.card - TRACK_PADDING,
        borderWidth: 1,
        borderColor: 'transparent',
        paddingHorizontal: space.md,
    },
    tabFill: { flex: 1 },
    tabCompact: { minHeight: 34, flexShrink: 1, paddingHorizontal: space.md, borderRadius: radii.chip - 1 },
    tabScroll: { paddingHorizontal: space.lg },
    tabSelected: {
        backgroundColor: colors.surface.canvas,
        borderColor: colors.border.light,
    },
    label: {
        ...typeScale.callout,
        color: colors.text.secondary,
    },
    labelCompact: {},
    labelSelected: {
        color: colors.text.primary,
    },
});
