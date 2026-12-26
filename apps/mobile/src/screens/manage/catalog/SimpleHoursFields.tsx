import { StyleSheet, Text, View } from 'react-native';
import { WEEK_DAYS, type SimpleHours } from '@shared-client/weekHours';

import { TimeField } from '../../../components/ui/DateTimeFields';
import { FieldRow } from '../../../components/ui/FormField';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import { ui } from './catalogUi';
import { WeekdayChips } from './WeekdayChips';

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
            <WeekdayChips days={WEEK_DAYS} picked={value.days} onToggle={toggle} disabled={disabled} testID={testID} />
            {problem ? <Text style={[ui.error, styles.problem]} accessibilityRole="alert">{t(problem === 'time' ? 'catalog.scheduling.simple.badTime' : 'catalog.scheduling.simple.noDays')}</Text> : null}
        </View>
    );
}

const styles = StyleSheet.create({
    label: { ...typeScale.caption, color: colors.text.secondary, marginBottom: space.xs },
    problem: { marginTop: space.sm },
});
