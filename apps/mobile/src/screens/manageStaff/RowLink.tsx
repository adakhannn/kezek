import type { ComponentProps } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text } from 'react-native';

import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { ui } from './ui';

/** A small action inside a row («+ Перерыв»): words in the accent colour, a full touch target, no box. */
export default function RowLink({ label, icon, spoken, onPress, disabled, expanded, testID }: {
    label: string;
    icon?: ComponentProps<typeof Ionicons>['name'];
    /** The whole action for a screen reader: which day it is about. */
    spoken?: string;
    onPress: () => void;
    disabled?: boolean;
    /** Set on a link that opens a part under it. */
    expanded?: boolean;
    testID?: string;
}) {
    return (
        <Pressable
            onPress={onPress}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={spoken ?? label}
            accessibilityState={{ disabled: !!disabled, ...(expanded === undefined ? {} : { expanded }) }}
            style={({ pressed }) => [styles.link, pressed ? ui.pressed : null, disabled ? ui.disabled : null]}
            testID={testID}
        >
            {icon ? <Ionicons name={icon} size={16} color={colors.tone.accent.fg} /> : null}
            <Text style={styles.text}>{label}</Text>
        </Pressable>
    );
}

const styles = StyleSheet.create({
    link: { minHeight: MIN_TOUCH_TARGET, flexDirection: 'row', alignItems: 'center', gap: space.xs },
    text: { ...typeScale.callout, color: colors.tone.accent.fg },
});
