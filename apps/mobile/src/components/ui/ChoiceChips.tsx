import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { radii, space, tabular, typeScale } from '../../constants/theme';
import MotionPressable from './MotionPressable';

export type ChoiceChipItem = {
    key: string;
    /** The part in weight 600: «Женская стрижка», «2 услуги», «Любой мастер». */
    strong: string;
    /** The rest in weight 400: «1 ч 40 мин». */
    rest?: string | null;
    /** Shows ▾: the chip opens a sheet. */
    dropdown?: boolean;
    onPress: () => void;
    accessibilityLabel?: string;
    accessibilityHint?: string;
};

const CHIP_HEIGHT = 36;
const HIT = (MIN_TOUCH_TARGET - CHIP_HEIGHT) / 2;

/**
 * The current choice of the time step as chips that open their editor (direction C §3.6):
 * «**Женская стрижка** 1 ч», «Любой мастер ▾», «Центр ▾». Wraps; 36 dp visual, 44 dp touch target.
 * Each chip is a button named by its full text (or `accessibilityLabel`).
 */
export default function ChoiceChips({ items, style, testID }: {
    items: readonly ChoiceChipItem[];
    style?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    return (
        <View style={[styles.row, style]} testID={testID}>
            {items.map((item) => (
                <MotionPressable
                    key={item.key}
                    onPress={item.onPress}
                    scale="small"
                    hitSlop={{ top: HIT, bottom: HIT }}
                    accessibilityRole="button"
                    accessibilityLabel={item.accessibilityLabel ?? [item.strong, item.rest].filter(Boolean).join(' ')}
                    accessibilityHint={item.accessibilityHint}
                    style={styles.chip}
                    testID={testID ? `${testID}-${item.key}` : undefined}
                >
                    {/* A long name is cut, never the duration: the name shrinks, the rest keeps its width. */}
                    <Text style={[styles.text, styles.strong]} numberOfLines={1} testID={testID ? `${testID}-${item.key}-strong` : undefined}>
                        {item.strong}
                    </Text>
                    {item.rest ? (
                        <Text style={[styles.text, styles.rest]} numberOfLines={1} testID={testID ? `${testID}-${item.key}-rest` : undefined}>
                            {item.rest}
                        </Text>
                    ) : null}
                    {item.dropdown ? (
                        <Ionicons name="chevron-down" size={14} color={colors.text.secondary} accessible={false} importantForAccessibility="no" />
                    ) : null}
                </MotionPressable>
            ))}
        </View>
    );
}

const styles = StyleSheet.create({
    row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, rowGap: space.sm },
    chip: {
        minHeight: CHIP_HEIGHT,
        maxWidth: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.xs,
        paddingHorizontal: space.md,
        borderRadius: radii.chip,
        borderWidth: 1,
        borderColor: colors.border.subtle,
        backgroundColor: colors.surface.card,
    },
    text: { ...typeScale.caption, color: colors.text.primary, flexShrink: 1, ...tabular },
    strong: { fontWeight: '600' },
    rest: { flexShrink: 0 },
});
