import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { space } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import RowLink from './RowLink';
import type { ScheduleDayPlan, TimeRange } from './types';
import { TimeField, ui } from './ui';

const MAX_RANGES = 8;

/**
 * The hours of one working day (the website's DayHoursEditor): one line of times, a break and more hours only when asked for.
 * `name` opens the spoken names of the fields («Понедельник: Начало»).
 */
export default function DayHoursFields({ day, onChange, name, disabled }: {
    day: ScheduleDayPlan;
    onChange: (day: ScheduleDayPlan) => void;
    name: string;
    disabled?: boolean;
}) {
    const { t } = useLanguage();
    const removable = day.breaks.length > 0 || day.intervals.length > 1;
    const row = (field: 'intervals' | 'breaks', range: TimeRange, index: number) => {
        const ranges = day[field];
        const set = (next: TimeRange[]) => onChange({ ...day, [field]: next });
        const change = (part: Partial<TimeRange>) => set(ranges.map((item, position) => (position === index ? { ...item, ...part } : item)));
        const several = ranges.length > 1;
        const spoken = field === 'breaks'
            ? `${name}: ${t('manageStaff.scheduleForm.breakLabel')}${several ? ` ${index + 1}` : ''}`
            : `${name}${several ? ` (${index + 1})` : ''}`;
        return (
            <View key={`${field}-${index}`}>
                {field === 'breaks' ? <Text style={ui.muted}>{t('manageStaff.scheduleForm.breakLabel')}</Text> : null}
                <View style={ui.row}>
                    <TimeField value={range.start} label={`${spoken}: ${t('manageStaff.scheduling.start')}`} disabled={disabled} onChange={(start) => change({ start })} />
                    <Text style={ui.muted}>–</Text>
                    <TimeField value={range.end} label={`${spoken}: ${t('manageStaff.scheduling.end')}`} disabled={disabled} onChange={(end) => change({ end })} />
                    {field === 'breaks' || several ? (
                        <Pressable
                            onPress={() => set(ranges.filter((_, position) => position !== index))}
                            disabled={disabled}
                            accessibilityRole="button"
                            accessibilityLabel={`${spoken}: ${t('manageStaff.scheduling.remove')}`}
                            style={({ pressed }) => [styles.remove, pressed ? ui.pressed : null, disabled ? ui.disabled : null]}
                        >
                            <Ionicons name="close" size={20} color={colors.text.secondary} />
                        </Pressable>
                    ) : removable ? <View style={styles.remove} /> : null}
                </View>
            </View>
        );
    };
    return (
        <View style={styles.root}>
            {day.intervals.map((range, index) => row('intervals', range, index))}
            {day.breaks.map((range, index) => row('breaks', range, index))}
            <View style={styles.links}>
                {day.breaks.length < MAX_RANGES ? (
                    <RowLink
                        icon="add"
                        label={t('manageStaff.scheduleForm.breakLabel')}
                        spoken={`${name}: ${t('manageStaff.scheduleForm.addBreak')}`}
                        onPress={() => onChange({ ...day, breaks: [...day.breaks, { start: '', end: '' }] })}
                        disabled={disabled}
                    />
                ) : null}
                {day.intervals.length < MAX_RANGES ? (
                    <RowLink
                        icon="add"
                        label={t('manageStaff.scheduleForm.moreHours')}
                        spoken={`${name}: ${t('manageStaff.scheduleForm.addInterval')}`}
                        onPress={() => onChange({ ...day, intervals: [...day.intervals, { start: '', end: '' }] })}
                        disabled={disabled}
                    />
                ) : null}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    root: { gap: space.sm },
    // The same place is kept free in the other lines, so that the times stand under each other.
    remove: { width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
    links: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.xl },
});
