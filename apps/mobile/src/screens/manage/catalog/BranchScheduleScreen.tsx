import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NO_SCHEDULE_CONFLICTS } from '@shared-client/scheduleConflicts';
import { asSimpleHours, dayToRepeat, DEFAULT_SIMPLE_HOURS, repeatDay, simpleHoursProblem, simpleWeek, type SimpleHours } from '@shared-client/weekHours';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import ActionBar from '../../../components/ui/ActionBar';
import { StatusPill } from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import { TimeField } from '../../../components/ui/DateTimeFields';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import Screen from '../../../components/ui/Screen';
import ScreenIntro from '../../../components/ui/ScreenIntro';
import { MIN_TOUCH_TARGET } from '../../../constants/accessibility';
import { colors } from '../../../constants/colors';
import { radii, space, typeScale } from '../../../constants/theme';
import { useLanguage, type MobileI18nKey } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import ScheduleConflictList, { scheduleConflictsOf } from '../../manageStaff/ScheduleConflictList';
import { useLaunchGuide } from '../overview/launchNav';
import {
    isTime,
    isValidScheduleDay,
    isValidWeek,
    MAX_RANGES,
    padTime,
    padWeek,
    scheduleWeek,
    usualBreak,
    usualHours,
    withIntervals,
} from './branchSchedule';
import { catalogApi, catalogKeys, type BranchScheduleRow, type TimeRange } from './catalogApi';
import { catalogErrorText } from './catalogErrors';
import { QueryState } from './catalogUi';
import { SimpleHoursFields } from './SimpleHoursFields';

type Props = NativeStackScreenProps<RootStackParamList, 'ManageBranchSchedule'>;

/** The opening hours of a branch: the website's BranchScheduleEditor (/dashboard/branches/[id]). */
export default function BranchScheduleScreen({ route, navigation }: Props) {
    const { bizId, bizName, branchId } = route.params;
    const guide = useLaunchGuide(navigation, { bizId, bizName, tz: route.params.tz ?? null });
    const query = useQuery({
        queryKey: catalogKeys.branch(bizId, branchId),
        queryFn: () => catalogApi.branch(bizId, branchId),
    });
    return (
        <QueryState query={query} skeleton="form">
            {(branch) => <ScheduleEditor bizId={bizId} branchId={branchId} initial={scheduleWeek(branch.schedule)} onSaved={() => void guide()} />}
        </QueryState>
    );
}

/**
 * While the open days of a branch are alike they are one time and the days it is for; days of their own and breaks are one press away.
 * A branch without hours gets the usual ones to start with and is told that they are not saved yet.
 */
function ScheduleEditor({ bizId, branchId, initial, onSaved }: { bizId: string; branchId: string; initial: BranchScheduleRow[]; onSaved: () => void }) {
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const [days, setDays] = useState(initial);
    const [isSet, setIsSet] = useState(() => initial.some((day) => day.intervals.length > 0));
    /** null: every day has hours of its own. */
    const [simple, setSimple] = useState<SimpleHours | null>(() => (isSet ? asSimpleHours(initial) : DEFAULT_SIMPLE_HOURS));
    const [problem, setProblem] = useState<'time' | 'days' | null>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [conflicts, setConflicts] = useState(NO_SCHEDULE_CONFLICTS);
    const [success, setSuccess] = useState(false);
    /** The day whose hours were just given to the others. */
    const [repeated, setRepeated] = useState<number | null>(null);

    const week = padWeek(days);
    const alike = asSimpleHours(week);
    const repeatable = dayToRepeat(week);
    const touched = () => {
        setError('');
        setProblem(null);
        setConflicts(NO_SCHEDULE_CONFLICTS);
        setSuccess(false);
        setRepeated(null);
    };
    const edit = (next: (current: BranchScheduleRow[]) => BranchScheduleRow[]) => {
        setDays(next);
        touched();
    };
    const change = (index: number, day: BranchScheduleRow) => edit((current) => current.map((item, i) => (i === index ? day : item)));

    const save = async () => {
        setError('');
        setConflicts(NO_SCHEDULE_CONFLICTS);
        setSuccess(false);
        const wrong = simple && simpleHoursProblem(simple);
        setProblem(wrong);
        if (wrong) return;
        const chosen = simple ? simpleWeek(simple) : week;
        setDays(chosen);
        if (!isValidWeek(chosen)) {
            setError(t('catalog.scheduling.invalid'));
            return;
        }
        setSaving(true);
        try {
            await catalogApi.saveSchedule(bizId, branchId, chosen);
            await queryClient.invalidateQueries({ queryKey: catalogKeys.branch(bizId, branchId) });
            setSuccess(true);
            setIsSet(chosen.some((day) => day.intervals.length > 0));
            onSaved();
        } catch (cause) {
            setConflicts(scheduleConflictsOf(cause));
            setError(catalogErrorText(cause, t('catalog.branches.schedule.error.server'), t));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Screen
            keyboard
            gap={space.md}
            testID="manage-branch-schedule-screen"
            footer={(
                <ActionBar
                    primary={{
                        title: t('catalog.branches.schedule.saveButton'),
                        onPress: () => void save(),
                        loading: saving,
                        testID: 'branch-schedule-save',
                    }}
                />
            )}
        >
            <View style={styles.intro}><ScreenIntro>{t('catalog.scheduling.branchHint')}</ScreenIntro></View>
            {!isSet ? <FeedbackBanner variant="warning" message={t('catalog.branches.schedule.notSet')} compact /> : null}
            {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
            <ScheduleConflictList bizId={bizId} conflicts={conflicts} withStaff />
            {success ? <FeedbackBanner variant="success" message={t('catalog.branches.schedule.success')} compact /> : null}
            {simple ? (
                <View>
                    <SimpleHoursFields value={simple} onChange={(value) => { setSimple(value); touched(); }} problem={problem} disabled={saving} testID="schedule-simple" />
                    <LinkButton title={t('catalog.scheduling.simple.perDay')} onPress={() => { edit(() => simpleWeek(simple)); setSimple(null); }} disabled={saving} />
                </View>
            ) : null}
            {!simple && alike ? (
                <LinkButton title={t('catalog.scheduling.simple.same')} onPress={() => { setSimple(alike); touched(); }} disabled={saving} />
            ) : null}
            {simple ? null : days.map((day, index) => {
                const label = t(`catalog.app.weekday.${day.day_of_week}` as MobileI18nKey);
                const closed = day.intervals.length === 0;
                return (
                    <Card key={day.day_of_week} variant="plain" padding="md" style={styles.day} accessibilityLabel={label}>
                        <View style={styles.dayHeader}>
                            <Text style={styles.dayName} accessibilityRole="header">{label}</Text>
                            {closed ? <StatusPill label={t('catalog.scheduling.closed')} tone="neutral" /> : null}
                        </View>
                        <RangesEditor
                            label={t('catalog.scheduling.work')}
                            ranges={day.intervals}
                            add={t(closed ? 'catalog.scheduling.setHours' : 'catalog.scheduling.addInterval')}
                            suggest={closed ? usualHours(week) : null}
                            disabled={saving}
                            onChange={(intervals) => change(index, withIntervals(day, intervals))}
                            testID={`schedule-${day.day_of_week}-work`}
                        />
                        {!closed ? (
                            <RangesEditor
                                label={t('catalog.scheduling.breaks')}
                                ranges={day.breaks}
                                add={t('catalog.scheduling.addBreak')}
                                suggest={usualBreak(day)}
                                disabled={saving}
                                onChange={(breaks) => change(index, { ...day, breaks })}
                                testID={`schedule-${day.day_of_week}-breaks`}
                            />
                        ) : null}
                        {index === repeatable && isValidScheduleDay(week[index]) ? (
                            <Button
                                title={t('catalog.scheduling.repeatEveryDay')}
                                onPress={() => {
                                    edit((current) => repeatDay(current, index));
                                    setRepeated(index);
                                }}
                                variant="outline"
                                size="sm"
                                disabled={saving}
                                leadingIcon={<Ionicons name="copy-outline" size={16} color={colors.text.primary} />}
                                style={styles.repeat}
                                testID="schedule-repeat"
                            />
                        ) : null}
                        {index === repeated && !success ? (
                            <FeedbackBanner variant="info" message={t('catalog.scheduling.repeatedEveryDay')} compact />
                        ) : null}
                    </Card>
                );
            })}
        </Screen>
    );
}

function LinkButton({ title, onPress, disabled }: { title: string; onPress: () => void; disabled: boolean }) {
    return <Button title={title} onPress={onPress} variant="ghost" size="sm" disabled={disabled} textStyle={styles.addText} style={styles.link} />;
}

/** The website's TimeRangesEditor: start – end pairs, remove, add up to 8. */
function RangesEditor({ label, ranges, add, suggest, onChange, disabled, testID }: {
    label: string;
    ranges: TimeRange[];
    /** The words of the button that adds a range, and the hours it starts with; empty times when nothing can be suggested. */
    add: string;
    suggest: TimeRange | null;
    onChange: (ranges: TimeRange[]) => void;
    disabled: boolean;
    testID: string;
}) {
    const { t } = useLanguage();
    const set = (index: number, part: 'start' | 'end', value: string) =>
        onChange(ranges.map((range, i) => (i === index ? { ...range, [part]: value } : range)));
    return (
        <View style={styles.ranges} testID={testID}>
            <Text style={styles.rangesLabel}>{label}</Text>
            {ranges.map((range, index) => {
                const invalid = (['start', 'end'] as const).some((part) => range[part] && !isTime(padTime(range[part])));
                return (
                    <View key={index}>
                        <View style={styles.rangeRow}>
                            {(['start', 'end'] as const).map((part) => {
                                const partLabel = t(part === 'start' ? 'catalog.scheduling.start' : 'catalog.scheduling.end');
                                const value = range[part];
                                return (
                                    <View key={part} style={styles.rangeCell}>
                                        {part === 'end' ? <Text style={styles.dash}>–</Text> : null}
                                        <TimeField
                                            label={`${label}: ${partLabel} ${index + 1}`}
                                            value={isTime(padTime(value)) ? padTime(value) : ''}
                                            onChange={(next) => set(index, part, next)}
                                            minuteInterval={5}
                                            disabled={disabled}
                                            compact
                                            style={styles.time}
                                            testID={`${testID}-${index}-${part}`}
                                        />
                                    </View>
                                );
                            })}
                            <Pressable
                                onPress={() => onChange(ranges.filter((_, i) => i !== index))}
                                disabled={disabled}
                                accessibilityRole="button"
                                accessibilityLabel={`${label}: ${t('catalog.scheduling.remove')} ${index + 1}`}
                                style={({ pressed }) => [styles.remove, pressed ? styles.pressed : null, disabled ? styles.disabled : null]}
                            >
                                <Ionicons name="close" size={20} color={colors.tone.danger.fg} />
                            </Pressable>
                        </View>
                        {invalid ? <Text style={styles.error} accessibilityRole="alert">{t('catalog.app.timeInvalid')}</Text> : null}
                    </View>
                );
            })}
            {ranges.length < MAX_RANGES ? (
                <Button
                    title={add}
                    onPress={() => onChange([...ranges, suggest ? { ...suggest } : { start: '', end: '' }])}
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    leadingIcon={<Ionicons name="add" size={16} color={colors.tone.accent.fg} />}
                    textStyle={styles.addText}
                    style={styles.add}
                />
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    // The line pulls the next block up, and the blocks of this screen stand closer than elsewhere.
    intro: { marginBottom: space.sm },
    day: { gap: space.md },
    dayHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
    dayName: { ...typeScale.headline, color: colors.text.primary },
    ranges: { gap: space.sm },
    rangesLabel: { ...typeScale.overline, color: colors.text.tertiary },
    rangeRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    rangeCell: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm },
    dash: { ...typeScale.body, color: colors.text.secondary },
    time: { flex: 1 },
    remove: {
        width: MIN_TOUCH_TARGET,
        height: MIN_TOUCH_TARGET,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: radii.md,
        backgroundColor: colors.tone.danger.bg,
    },
    pressed: { opacity: colors.interactive.pressedOpacity },
    disabled: { opacity: colors.interactive.disabledOpacity },
    error: { ...typeScale.caption, color: colors.tone.danger.fg, marginTop: space.xs },
    add: { alignSelf: 'flex-start', paddingHorizontal: space.sm },
    link: { alignSelf: 'flex-start', paddingHorizontal: 0, marginTop: space.sm },
    addText: { color: colors.tone.accent.fg },
    repeat: { alignSelf: 'flex-start' },
});
