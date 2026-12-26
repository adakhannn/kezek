import { useState, type ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';

/**
 * A part of a form that most people leave as it is, folded under its name (the website's <details>).
 * `keepOpen`: something inside needs attention, a refused field for example.
 */
export default function Fold({ title, hint, startsOpen = false, keepOpen = false, children, testID }: {
    title: string;
    hint?: string;
    startsOpen?: boolean;
    keepOpen?: boolean;
    children: ReactNode;
    testID?: string;
}) {
    const [unfolded, setUnfolded] = useState(startsOpen);
    const open = unfolded || keepOpen;
    return (
        <View style={styles.root}>
            <Pressable
                onPress={() => setUnfolded(!open)}
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                style={({ pressed }) => [styles.head, pressed ? styles.pressed : null]}
                testID={testID}
            >
                <View style={styles.words}>
                    <Text style={styles.title}>{title}</Text>
                    {hint ? <Text style={styles.hint}>{hint}</Text> : null}
                </View>
                <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.text.tertiary} />
            </Pressable>
            {open ? <View style={styles.body}>{children}</View> : null}
        </View>
    );
}

const styles = StyleSheet.create({
    root: { borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border.subtle },
    head: { minHeight: MIN_TOUCH_TARGET + space.sm, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
    words: { flex: 1, gap: space.xxs },
    title: { ...typeScale.bodyStrong, color: colors.text.primary },
    hint: { ...typeScale.caption, color: colors.text.secondary },
    pressed: { opacity: colors.interactive.pressedOpacity },
    body: { gap: space.lg, paddingTop: space.sm, paddingBottom: space.lg },
});
