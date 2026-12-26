import { Pressable, StyleSheet, Text, View } from 'react-native';

import { MIN_TOUCH_TARGET } from '../../../constants/accessibility';
import { colors } from '../../../constants/colors';
import { radii, space, typeScale } from '../../../constants/theme';
import { useLanguage, type MobileI18nKey } from '../../../i18n';
import { ISO_DAY_KEYS } from '../../manageStaff/explicitSchedule';
import { ui } from './catalogUi';

/** The full name of a weekday; 0 (or the ISO 7) is Sunday. */
export const weekdayName = (day: number) => `catalog.app.weekday.${day % 7}` as MobileI18nKey;

/** Several days of the week to tick on one line (0 is Sunday). */
export function WeekdayChips({ days, picked, onToggle, disabled = false, testID }: {
    days: readonly number[];
    picked: readonly number[];
    onToggle: (day: number) => void;
    disabled?: boolean;
    testID: string;
}) {
    const { t } = useLanguage();
    return (
        <View style={styles.days}>
            {days.map((day) => {
                const on = picked.includes(day);
                return (
                    <Pressable
                        key={day}
                        onPress={() => onToggle(day)}
                        disabled={disabled}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: on, disabled }}
                        accessibilityLabel={t(weekdayName(day))}
                        style={({ pressed }) => [styles.day, on ? styles.dayOn : null, pressed ? ui.pressed : null, disabled ? ui.disabled : null]}
                        testID={`${testID}-day-${day}`}
                    >
                        <Text style={[styles.dayText, on ? styles.dayTextOn : null]}>{t(ISO_DAY_KEYS[String(day || 7)])}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}

const styles = StyleSheet.create({
    // Seven in one row at 320 dp.
    days: { flexDirection: 'row', gap: space.xs },
    day: {
        flex: 1, minHeight: MIN_TOUCH_TARGET, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center',
        borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border.light, backgroundColor: colors.surface.card,
    },
    dayOn: { borderColor: colors.accent.fill, backgroundColor: colors.accent.fill },
    dayText: { ...typeScale.callout, color: colors.text.tertiary },
    dayTextOn: { color: colors.accent.onFill },
});
