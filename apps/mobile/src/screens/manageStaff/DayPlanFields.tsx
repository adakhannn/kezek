import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import Button from '../../components/ui/Button';
import ButtonRow from '../../components/ui/ButtonRow';
import { CheckboxRow } from '../../components/ui/SelectionRow';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { WeekdayChips } from '../manage/catalog/WeekdayChips';
import DayHoursFields from './DayHoursFields';
import { branchFit, cloneDay, rangesText, startingHours } from './explicitSchedule';
import RowLink from './RowLink';
import type { ScheduleDayPlan, TimeRange, WeekPlan } from './types';
import { ui } from './ui';

export type DayPlanRow = {
    /** The key of the day in the plan: '1'..'7' of a week, '1'..'28' of a cycle, 'day' of one date. */
    key: string;
    name: string;
    day: ScheduleDayPlan;
    /** The open hours of the branch on that weekday; null when they are not known or say nothing (a cycle). */
    open?: TimeRange[] | null;
};

/**
 * The days of a schedule, a short row each in one card (the website's WeekEditor and CycleFields): a tick makes it a working day, the
 * hours stand under its name. `copyable`: «На другие дни» copies the hours of a weekday. The branch is named only where its hours differ.
 */
export default function DayPlanFields({ rows, onChange, copyable = false, disabled }: {
    rows: DayPlanRow[];
    /** The changed days only. */
    onChange: (changed: WeekPlan) => void;
    copyable?: boolean;
    disabled?: boolean;
}) {
    const { t } = useLanguage();
    const worksWord = t('manageStaff.scheduleForm.weekWorks');
    const [copyFrom, setCopyFrom] = useState<string | null>(null);
    const [copyTo, setCopyTo] = useState<number[]>([]);
    const toggle = ({ key, open }: DayPlanRow, works: boolean) => onChange({
        [key]: works ? startingHours(rows.map((row) => row.day), open) : { intervals: [], breaks: [] },
    });
    const copyPanel = ({ key, name, day }: DayPlanRow) => {
        // The chips count Sunday as 0, a week keeps it as '7'.
        const others = rows.filter((row) => row.key !== key).map((row) => Number(row.key) % 7);
        const copy = () => {
            onChange(Object.fromEntries(copyTo.map((other) => [String(other || 7), cloneDay(day)])));
            setCopyFrom(null);
        };
        return (
            <View style={styles.copy} testID="schedule-copy">
                <Text style={ui.text}>{t('manageStaff.scheduleForm.copyTitle', { day: name })}</Text>
                <WeekdayChips
                    days={others}
                    picked={copyTo}
                    onToggle={(other) => setCopyTo((picked) => (picked.includes(other) ? picked.filter((item) => item !== other) : [...picked, other]))}
                    disabled={disabled}
                    testID="schedule-copy"
                />
                <View style={styles.links}>
                    <RowLink label={t('manageStaff.scheduleForm.copyWeekdays')} onPress={() => setCopyTo(others.filter((other) => other >= 1 && other <= 5))} disabled={disabled} />
                    <RowLink label={t('manageStaff.scheduleForm.copyAll')} onPress={() => setCopyTo(others)} disabled={disabled} />
                </View>
                <ButtonRow mainLast="wide">
                    <Button title={t('manageStaff.common.cancel')} onPress={() => setCopyFrom(null)} variant="ghost" />
                    <Button title={t('manageStaff.scheduleForm.copyApply')} onPress={copy} disabled={disabled || !copyTo.length} variant="secondary" />
                </ButtonRow>
            </View>
        );
    };
    return (
        <View style={styles.card}>
            {rows.map((row, index) => {
                const { key, name, day, open } = row;
                const works = day.intervals.length > 0;
                const copying = copyable && works && copyFrom === key;
                const hint = open && !(works && rangesText(open) === rangesText(day.intervals)) ? (
                    <Text style={[ui.muted, works ? styles.hint : null, works && branchFit(open, day) !== 'ok' ? styles.problem : null]}>
                        {open.length ? t('manageStaff.scheduleForm.branchHoursShort', { hours: rangesText(open) }) : t('branchClosed.short')}
                    </Text>
                ) : null;
                return (
                    <View key={key} testID={`schedule-edit-${key}`}>
                        {index > 0 ? <View style={ui.hairline} /> : null}
                        <View style={styles.day}>
                            <View style={styles.head}>
                                <CheckboxRow
                                    label={name}
                                    accessibilityLabel={name === worksWord ? name : `${name}: ${worksWord}`}
                                    checked={works}
                                    onChange={(next) => toggle(row, next)}
                                    disabled={disabled}
                                    style={styles.tick}
                                />
                                {works ? (copyable ? (
                                    <RowLink
                                        icon="copy-outline"
                                        label={t('manageStaff.scheduleForm.copyShort')}
                                        spoken={`${name}: ${t('manageStaff.scheduleForm.copyTo')}`}
                                        onPress={() => { setCopyFrom(copying ? null : key); setCopyTo([]); }}
                                        disabled={disabled}
                                        expanded={copying}
                                    />
                                ) : null) : (
                                    <View style={styles.off}>
                                        <Text style={styles.offText}>{t('manageStaff.scheduling.off')}</Text>
                                        {hint}
                                    </View>
                                )}
                            </View>
                            {works ? (
                                <>
                                    <DayHoursFields day={day} name={name} onChange={(value) => onChange({ [key]: value })} disabled={disabled} />
                                    {hint}
                                </>
                            ) : null}
                            {copying ? copyPanel(row) : null}
                        </View>
                    </View>
                );
            })}
        </View>
    );
}

const styles = StyleSheet.create({
    card: { backgroundColor: colors.surface.card, borderRadius: radii.lg, paddingHorizontal: space.lg, paddingVertical: space.xs },
    day: { paddingVertical: space.xs },
    // With large letters the action goes under the name of the day.
    head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.sm },
    tick: { flexGrow: 1, minWidth: '50%' },
    off: { alignItems: 'flex-end', marginLeft: 'auto' },
    offText: { ...typeScale.body, color: colors.text.secondary },
    hint: { marginBottom: space.sm },
    problem: { color: colors.tone.danger.fg },
    copy: { backgroundColor: colors.fill.input, borderRadius: radii.md, padding: space.md, gap: space.sm, marginBottom: space.sm },
    links: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.xl },
});
