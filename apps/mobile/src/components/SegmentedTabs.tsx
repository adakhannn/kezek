import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { MIN_TOUCH_TARGET } from '../constants/accessibility';
import { colors } from '../constants/colors';
import { FONT_FAMILY, layout, radii, space } from '../constants/theme';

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
    /** A small inline control (36 high, content width, 44 touch target via hitSlop): Home's audience toggle. */
    compact?: boolean;
};

/** Two to four mutually exclusive views of one screen (upcoming / past, today / upcoming). */
export default function SegmentedTabs<T extends string>({ tabs, value, onChange, testID, scrollable, compact = false }: Props<T>) {
    const scroll = !compact && (scrollable ?? tabs.length > 3);
    const items = tabs.map((tab) => {
        const selected = tab.key === value;
        return (
            <Pressable
                key={tab.key}
                onPress={() => onChange(tab.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                accessibilityLabel={tab.label}
                hitSlop={compact ? { top: 4, bottom: 4 } : undefined}
                style={[styles.tab, compact ? styles.tabCompact : scroll ? styles.tabScroll : styles.tabFill, selected ? styles.tabSelected : null]}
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
        <View style={[styles.wrap, compact ? styles.wrapCompact : styles.wrapSpaced]} accessibilityRole="tablist" testID={testID}>
            {items}
        </View>
    );
}

const styles = StyleSheet.create({
    wrap: {
        flexDirection: 'row',
        padding: space.xs,
        gap: space.xs,
        borderRadius: radii.lg,
        backgroundColor: colors.surface.card,
    },
    wrapSpaced: { marginBottom: space.lg },
    wrapCompact: { alignSelf: 'flex-start', padding: 2, gap: 2, borderRadius: radii.md },
    scrollBleed: { flexGrow: 0, marginHorizontal: -layout.gutter, marginBottom: space.lg },
    scrollContent: { paddingHorizontal: layout.gutter },
    tab: {
        minHeight: MIN_TOUCH_TARGET,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: radii.md,
        paddingHorizontal: space.md,
    },
    tabFill: { flex: 1 },
    tabCompact: { minHeight: 36, paddingHorizontal: space.lg, borderRadius: radii.sm },
    tabScroll: { paddingHorizontal: space.lg },
    tabSelected: {
        backgroundColor: colors.accent.fill,
    },
    label: {
        fontFamily: FONT_FAMILY,
        fontSize: 15,
        fontWeight: '600',
        color: colors.text.secondary,
    },
    labelCompact: { fontSize: 14, fontWeight: '500' },
    labelSelected: {
        color: colors.accent.onFill,
    },
});
