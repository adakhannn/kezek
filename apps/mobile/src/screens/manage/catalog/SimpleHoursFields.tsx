import { Pressable, StyleSheet, Text, View } from 'react-native';
import { WEEK_DAYS, type SimpleHours } from '@shared-client/weekHours';

import { TimeField } from '../../../components/ui/DateTimeFields';
import { FieldRow } from '../../../components/ui/FormField';
import { MIN_TOUCH_TARGET } from '../../../constants/accessibility';
import { colors } from '../../../constants/colors';
import { radii, space, typeScale } from '../../../constants/theme';
import { useLanguage, type MobileI18nKey } from '../../../i18n';
import { ISO_DAY_KEYS } from '../../manageStaff/explicitSchedule';
import { ui } from './catalogUi';

/** One opening time and the days it is for: the hours of a new branch are asked this way (the website's SimpleHoursFields). */
export function SimpleHoursFields({ value, onChange, problem, disabled = false, testID }: {
    value: SimpleHours;
    onChange: (value: SimpleHours) => void;
    /** What the last save refused (simpleHoursProblem). */
    problem?: 'time' | 'days' | null;
    disabled?: boolean;
    testID: string;
}) {
    const { t } = useLanguage();
    const toggle = (day: number) => onChange({
        ...value, days: WEEK_DAYS.filter((other) => (other === day ? !value.days.includes(day) : value.days.includes(other))),
    });
    return (
        <View>
            <FieldRow>
                <TimeField label={t('catalog.scheduling.simple.from')} value={value.start} onChange={(start) => onChange({ ...value, start })} minuteInterval={5} disabled={disabled} testID={`${testID}-start`} />
                <TimeField label={t('catalog.scheduling.simple.to')} value={value.end} onChange={(end) => onChange({ ...value, end })} minuteInterval={5} disabled={disabled} testID={`${testID}-end`} />
            </FieldRow>
            <Text style={styles.label}>{t('catalog.scheduling.simple.days')}</Text>
            <View style={styles.days}>
                {WEEK_DAYS.map((day) => {
                    const on = value.days.includes(day);
                    return (
                        <Pressable
                            key={day}
                            onPress={() => toggle(day)}
                            disabled={disabled}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: on, disabled }}
                            accessibilityLabel={t(`catalog.app.weekday.${day}` as MobileI18nKey)}
                            style={({ pressed }) => [styles.day, on ? styles.dayOn : null, pressed ? ui.pressed : null, disabled ? ui.disabled : null]}
                            testID={`${testID}-day-${day}`}
                        >
                            <Text style={[styles.dayText, on ? styles.dayTextOn : null]}>{t(ISO_DAY_KEYS[String(day || 7)])}</Text>
                        </Pressable>
                    );
                })}
            </View>
            {problem ? <Text style={[ui.error, styles.problem]} accessibilityRole="alert">{t(problem === 'time' ? 'catalog.scheduling.simple.badTime' : 'catalog.scheduling.simple.noDays')}</Text> : null}
        </View>
    );
}

const styles = StyleSheet.create({
    label: { ...typeScale.caption, color: colors.text.secondary, marginBottom: space.xs },
    // Seven in one row at 320 dp.
    days: { flexDirection: 'row', gap: space.xs },
    day: {
        flex: 1, minHeight: MIN_TOUCH_TARGET, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center',
        borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border.light, backgroundColor: colors.surface.card,
    },
    dayOn: { borderColor: colors.accent.fill, backgroundColor: colors.accent.fill },
    dayText: { ...typeScale.callout, color: colors.text.tertiary },
    dayTextOn: { color: colors.accent.onFill },
    problem: { marginTop: space.sm },
});
