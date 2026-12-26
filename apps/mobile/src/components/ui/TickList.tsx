import { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import Section from './Section';
import { CheckboxRow } from './SelectionRow';

export type TickItem = { id: string; title: string; note?: string };

/** More rows than this are folded under their count: a form stays short in a salon with forty services. */
const OPEN_ROWS = 6;

/**
 * Some of a list, by ticks (the website's TickList): "which services", "which masters" inside a form. From four rows on one press
 * takes or clears all of them.
 */
export default function TickList({ label, hint, items, ticked, onChange, disabled = false, all = true, error, testID }: {
    label?: string;
    hint?: string;
    items: TickItem[];
    ticked: ReadonlySet<string>;
    /** The rows pressed and their new state. */
    onChange: (ids: string[], on: boolean) => void;
    disabled?: boolean;
    /** Off where every tick is saved at once. */
    all?: boolean;
    error?: string;
    testID?: string;
}) {
    const { t } = useLanguage();
    const folds = items.length > OPEN_ROWS;
    const [unfolded, setUnfolded] = useState(false);
    const open = !folds || unfolded;
    const count = items.filter(({ id }) => ticked.has(id)).length;
    const full = count === items.length;

    return (
        <Section
            title={label}
            caption={hint}
            actionLabel={all && open && !disabled && items.length > 3 ? t(full ? 'ui.tick.none' : 'ui.tick.all') : undefined}
            onAction={() => onChange(items.map(({ id }) => id), !full)}
            gap={space.sm}
            testID={testID}
        >
            <View style={styles.card}>
                {folds ? (
                    <Pressable
                        onPress={() => setUnfolded((now) => !now)}
                        accessibilityRole="button"
                        accessibilityState={{ expanded: open }}
                        style={({ pressed }) => [styles.toggle, pressed ? styles.pressed : null]}
                        testID={testID ? `${testID}-toggle` : undefined}
                    >
                        <Text style={styles.count}>{t('ui.tick.count', { count, total: items.length })}</Text>
                        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.text.tertiary} />
                    </Pressable>
                ) : null}
                {open ? items.map(({ id, title, note }, index) => (
                    <View key={id}>
                        {folds || index > 0 ? <View style={styles.hairline} /> : null}
                        <CheckboxRow
                            label={title}
                            hint={note}
                            checked={ticked.has(id)}
                            onChange={(on) => onChange([id], on)}
                            disabled={disabled}
                            testID={testID ? `${testID}-${id}` : undefined}
                        />
                    </View>
                )) : null}
            </View>
            {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
        </Section>
    );
}

const styles = StyleSheet.create({
    card: { backgroundColor: colors.surface.card, borderRadius: radii.lg, paddingHorizontal: space.lg, paddingVertical: space.xs },
    toggle: { minHeight: MIN_TOUCH_TARGET, flexDirection: 'row', alignItems: 'center', gap: space.sm },
    count: { ...typeScale.body, color: colors.text.primary, flex: 1 },
    hairline: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border.subtle },
    pressed: { opacity: colors.interactive.pressedOpacity },
    error: { ...typeScale.caption, color: colors.tone.danger.fg },
});
