import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import {
    cellsToDecide, shiftTeamWeek, teamCellKey, teamCellState, teamDayEditable, teamDaySpan,
    type TeamCellState, type TeamDay, type TeamMember, type TeamWeek,
} from '@shared-client/teamWeek';

import BookingsToDecideSection from '../../components/BookingsToDecideSection';
import { useBookingsToDecide } from '../../components/bookingsToDecide';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import Screen from '../../components/ui/Screen';
import ScreenIntro from '../../components/ui/ScreenIntro';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useLanguage, type MobileI18nKey } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';
import { isoWeekdayOfYmd } from '../../utils/businessWeek';
import BranchClosuresSection from '../manage/catalog/BranchClosuresSection';
import { fetchTeamWeek } from '../manageStaff/api';
import { staffErrorMessage } from '../manageStaff/errors';
import { staffQueryKeys } from '../manageStaff/queryKeys';
import { dmy } from '../manageStaff/ui';
import TimeOffRequestsSection from './TimeOffRequestsSection';

type Navigation = NativeStackNavigationProp<RootStackParamList, 'ManageSchedule'>;

export const WEEKDAY_KEYS: Record<number, MobileI18nKey> = {
    1: 'manageStaff.staff.schedule.dayOfWeek.monday',
    2: 'manageStaff.staff.schedule.dayOfWeek.tuesday',
    3: 'manageStaff.staff.schedule.dayOfWeek.wednesday',
    4: 'manageStaff.staff.schedule.dayOfWeek.thursday',
    5: 'manageStaff.staff.schedule.dayOfWeek.friday',
    6: 'manageStaff.staff.schedule.dayOfWeek.saturday',
    7: 'manageStaff.staff.schedule.dayOfWeek.sunday',
};

const CELL: Record<TeamCellState, { backgroundColor: string; color: string }> = {
    works: { backgroundColor: colors.tone.accent.bg, color: colors.text.primary },
    off: { backgroundColor: 'transparent', color: colors.text.muted },
    not_working: { backgroundColor: colors.tone.warning.bg, color: colors.tone.warning.fg },
    closed: { backgroundColor: colors.surface.elevated, color: colors.text.muted },
    unset: { backgroundColor: 'transparent', color: colors.text.muted },
};

const ranges = (items: { start: string; end: string }[]) => items.map((range) => `${range.start}–${range.end}`).join(', ');

/** The words of a cell for a screen reader and the legend. */
export function useCellStatus() {
    const { t } = useLanguage();
    return useCallback((day: TeamDay) => {
        const state = teamCellState(day);
        return state === 'works' ? ranges(day.intervals) : t(state === 'off' ? 'manageStaff.scheduling.off' : state === 'not_working' ? 'manageStaff.scheduleForm.absence'
            : state === 'closed' ? 'branchClosed.short' : 'manageStaff.scheduleForm.unconfigured');
    }, [t]);
}

/**
 * «График» (the website's /dashboard/schedule, schedule step 5): «Нужно решить», the week of the team (a row per master, seven
 * narrow days), the day card on a tap, «Задать график» for a master without one, «Настройки выходных» when the picks are on and
 * «Закрыть филиал на даты». «Просьбы о выходном» stand under «Нужно решить» (step 9). The master's name opens the master's schedule: the regular week and absences.
 */
export default function ManageScheduleScreen() {
    const navigation = useNavigation<Navigation>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageSchedule'>>();
    const { t } = useLanguage();
    const [from, setFrom] = useState<string | null>(null);
    const base = { bizId: params.bizId, bizName: params.bizName, tz: params.tz ?? null };
    const week = useQuery({
        queryKey: staffQueryKeys.teamWeek(params.bizId, from),
        queryFn: () => fetchTeamWeek(params.bizId, from),
        placeholderData: (previous) => previous,
    });
    const toDecide = useBookingsToDecide(params.bizId);
    const outlined = useMemo(() => cellsToDecide(toDecide.bookings, week.data?.timezone ?? 'Asia/Bishkek'), [toDecide.bookings, week.data?.timezone]);
    const [notice, setNotice] = useState(params.notice ?? '');
    useEffect(() => { if (params.notice) setNotice(params.notice); }, [params.notice]);
    // Back from the day card: what was saved shows at once.
    const focused = useRef(false);
    const { refetch } = week;
    useFocusEffect(useCallback(() => {
        if (focused.current) void refetch();
        focused.current = true;
    }, [refetch]));

    const data = week.data;
    const openDay = (member: TeamMember, day: TeamDay) => {
        setNotice('');
        navigation.navigate('ManageScheduleDay', { ...base, staffId: member.id, staffName: member.name, date: day.date, branchId: member.branchId ?? undefined });
    };
    const openMaster = (member: TeamMember) => navigation.navigate('ManageStaffSchedule', { ...base, staffId: member.id, staffName: member.name });

    return (
        <Screen refreshing={week.isRefetching} onRefresh={() => void week.refetch()} testID="manage-schedule">
            <ScreenIntro>{t('teamSchedule.intro')}</ScreenIntro>
            {notice ? <FeedbackBanner variant="success" message={notice} compact onClose={() => setNotice('')} /> : null}
            <BookingsToDecideSection bizId={params.bizId} timezone={data?.timezone ?? params.tz} />
            <TimeOffRequestsSection bizId={params.bizId} timezone={data?.timezone ?? params.tz} onApproved={() => void week.refetch()} onNotice={setNotice} />
            <WeekPager week={data ?? null} disabled={week.isFetching} onChange={setFrom} />
            {week.isLoading ? <SkeletonCard lines={5} /> : null}
            {!data && week.isError ? (
                <ErrorState title={t('teamSchedule.loadError')} message={staffErrorMessage(week.error, t('staff.checkConnection'), t)} onRetry={() => void week.refetch()} />
            ) : null}
            {data && week.isError ? <ErrorState compact title={t('teamSchedule.loadError')} onRetry={() => void week.refetch()} /> : null}
            {data && data.staff.length === 0 ? <EmptyState title={t('teamSchedule.noStaff')} /> : null}
            {data && data.staff.length > 0 ? (
                <>
                    <WeekGrid week={data} outlined={outlined} onOpen={openDay} onMaster={openMaster} />
                    <Legend />
                </>
            ) : null}
            {data?.daysOffSettings ? (
                <ListGroup>
                    <ListRow
                        icon="calendar-clear-outline"
                        title={t('teamSchedule.daysOffSettings')}
                        subtitle={t('teamSchedule.daysOffSettingsHint')}
                        subtitleNumberOfLines={3}
                        onPress={() => navigation.navigate('ManageDaysOff', base)}
                        testID="schedule-days-off-settings"
                    />
                </ListGroup>
            ) : null}
            {data ? <BranchClosuresSection bizId={params.bizId} timezone={data.timezone} branches={data.branches} /> : null}
        </Screen>
    );
}

function WeekPager({ week, disabled, onChange }: { week: TeamWeek | null; disabled: boolean; onChange: (from: string | null) => void }) {
    const { t } = useLanguage();
    const thisWeek = !week || (week.today >= week.from && week.today <= week.to);
    const button = (icon: 'chevron-back' | 'chevron-forward', label: string, days: number) => (
        <Pressable
            onPress={() => week && onChange(shiftTeamWeek(week.from, days))}
            disabled={disabled || !week}
            accessibilityRole="button"
            accessibilityLabel={label}
            style={({ pressed }) => [styles.pagerButton, pressed ? styles.pressed : null, disabled ? styles.disabled : null]}
        >
            <Ionicons name={icon} size={20} color={colors.text.primary} />
        </Pressable>
    );
    return (
        <View style={styles.pager}>
            {button('chevron-back', t('teamSchedule.prevWeek'), -7)}
            <Text style={styles.pagerLabel} numberOfLines={1} accessibilityLiveRegion="polite" testID="team-week-range">
                {week ? `${dmy(week.from).slice(0, 5)} — ${dmy(week.to).slice(0, 5)}` : ''}
            </Text>
            <Pressable
                onPress={() => onChange(null)}
                disabled={disabled || thisWeek}
                accessibilityRole="button"
                accessibilityState={{ disabled: disabled || thisWeek }}
                style={({ pressed }) => [styles.pagerToday, pressed ? styles.pressed : null, thisWeek ? styles.disabled : null]}
            >
                <Text style={styles.pagerTodayText}>{t('teamSchedule.thisWeek')}</Text>
            </Pressable>
            {button('chevron-forward', t('teamSchedule.nextWeek'), 7)}
        </View>
    );
}

/** A row per master, seven narrow days: the week fits a 375 px phone without scrolling sideways. */
function WeekGrid({ week, outlined, onOpen, onMaster }: {
    week: TeamWeek; outlined: Map<string, number>; onOpen: (member: TeamMember, day: TeamDay) => void; onMaster: (member: TeamMember) => void;
}) {
    const { t } = useLanguage();
    const status = useCellStatus();
    return (
        <View style={styles.grid} testID="team-week">
            <View style={[styles.row, styles.headRow]}>
                <Text style={[styles.nameCell, styles.headText]}>{t('teamSchedule.master')}</Text>
                {week.dates.map((date) => (
                    <View key={date} style={styles.dayCell}>
                        <Text style={[styles.headText, date === week.today ? styles.today : null]}>{t(WEEKDAY_KEYS[isoWeekdayOfYmd(date)])}</Text>
                        <Text style={[styles.headDay, date === week.today ? styles.today : null]}>{Number(date.slice(8))}</Text>
                    </View>
                ))}
            </View>
            {week.staff.map((member) => (
                <View key={member.id} style={styles.row} testID={`team-row-${member.id}`}>
                    <View style={styles.nameCell}>
                        <Pressable
                            onPress={() => onMaster(member)}
                            accessibilityRole="link"
                            accessibilityLabel={t('teamSchedule.openMaster', { name: member.name })}
                            style={({ pressed }) => [styles.nameButton, pressed ? styles.pressed : null]}
                        >
                            <Text style={styles.name} numberOfLines={2}>{member.name}</Text>
                        </Pressable>
                        {!member.scheduleSet ? (
                            <Pressable onPress={() => onMaster(member)} accessibilityRole="button" testID={`team-set-${member.id}`} hitSlop={6}>
                                <Text style={styles.setLink}>{t('teamSchedule.setSchedule')}</Text>
                            </Pressable>
                        ) : null}
                    </View>
                    {week.dates.map((date) => {
                        const day = member.days.find((item) => item.date === date);
                        return (
                            <View key={date} style={styles.dayCell}>
                                {day ? <Cell day={day} name={member.name} today={week.today} status={status(day)}
                                    toDecide={outlined.get(teamCellKey(member.id, date)) ?? 0} onOpen={() => onOpen(member, day)} /> : null}
                            </View>
                        );
                    })}
                </View>
            ))}
        </View>
    );
}

function Cell({ day, name, today, status, toDecide, onOpen }: {
    day: TeamDay; name: string; today: string; status: string; toDecide: number; onOpen: () => void;
}) {
    const { t } = useLanguage();
    const state = teamCellState(day);
    const span = teamDaySpan(day);
    const editable = teamDayEditable(day, today);
    const label = [
        t('teamSchedule.cellLabel', { name, date: `${t(WEEKDAY_KEYS[isoWeekdayOfYmd(day.date)])} ${dmy(day.date)}`, status }),
        day.source === 'day' ? t('teamSchedule.cellChanged') : '',
        toDecide ? t('teamSchedule.cellToDecide', { count: toDecide }) : '',
    ].filter(Boolean).join(', ');
    const tone = CELL[state];
    return (
        <Pressable
            onPress={onOpen}
            disabled={!editable}
            accessibilityRole={editable ? 'button' : 'text'}
            accessibilityLabel={label}
            accessibilityState={{ disabled: !editable }}
            testID={`team-cell-${day.date}`}
            style={({ pressed }) => [
                styles.cell, { backgroundColor: tone.backgroundColor },
                toDecide > 0 ? styles.cellToDecide : null, day.date < today ? styles.past : null, pressed ? styles.pressed : null,
            ]}
        >
            {span ? (
                <>
                    <Text style={[styles.cellText, { color: tone.color }]}>{span.start}</Text>
                    <Text style={[styles.cellText, { color: tone.color }]}>{span.end}</Text>
                </>
            ) : (
                <Text style={[styles.cellText, { color: tone.color }]} numberOfLines={1} adjustsFontSizeToFit>
                    {state === 'off' ? '—' : state === 'unset' ? '?' : t(state === 'closed' ? 'teamSchedule.cell.closed' : 'teamSchedule.cell.notWorking')}
                </Text>
            )}
            {day.source === 'day' ? <View style={styles.changedDot} /> : null}
        </Pressable>
    );
}

function Legend() {
    const { t } = useLanguage();
    const item = (mark: ReactNode, text: string) => (
        <View style={styles.legendItem} key={text}>{mark}<Text style={styles.legendText}>{text}</Text></View>
    );
    const box = (state: TeamCellState, content: string) => (
        <View style={[styles.legendBox, { backgroundColor: CELL[state].backgroundColor }]}><Text style={[styles.legendBoxText, { color: CELL[state].color }]}>{content}</Text></View>
    );
    return (
        <View style={styles.legend} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {item(box('works', '10:00'), t('teamSchedule.legend.works'))}
            {item(box('off', '—'), t('manageStaff.scheduling.off'))}
            {item(box('not_working', t('teamSchedule.cell.notWorking')), t('manageStaff.scheduleForm.absence'))}
            {item(box('closed', t('teamSchedule.cell.closed')), t('branchClosed.short'))}
            {item(box('unset', '?'), t('manageStaff.scheduleForm.unconfigured'))}
            {item(<View style={styles.legendDot} />, t('teamSchedule.legend.changed'))}
            {item(<View style={[styles.legendBox, styles.cellToDecide]} />, t('teamSchedule.legend.toDecide'))}
        </View>
    );
}

const styles = StyleSheet.create({
    pager: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    pagerButton: {
        width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center',
        borderRadius: radii.md, backgroundColor: colors.fill.input,
    },
    pagerLabel: { ...typeScale.bodyStrong, color: colors.text.primary, flex: 1, textAlign: 'center' },
    pagerToday: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radii.md, backgroundColor: colors.tone.accent.bg },
    pagerTodayText: { ...typeScale.callout, fontWeight: '600', color: colors.tone.accent.fg },
    pressed: { opacity: 0.7 },
    disabled: { opacity: 0.45 },
    grid: { backgroundColor: colors.surface.card, borderRadius: radii.lg, paddingVertical: space.xs, paddingHorizontal: space.xs },
    row: { flexDirection: 'row', alignItems: 'center', paddingVertical: space.xxs },
    headRow: { paddingBottom: space.xs },
    nameCell: { width: 72, paddingRight: space.xs },
    nameButton: { minHeight: 32, justifyContent: 'center' },
    name: { ...typeScale.label, color: colors.text.primary, fontWeight: '600' },
    setLink: { ...typeScale.micro, color: colors.tone.accent.fg, fontWeight: '600', textDecorationLine: 'underline' },
    headText: { ...typeScale.micro, color: colors.text.muted, textAlign: 'center' },
    headDay: { ...typeScale.label, color: colors.text.secondary, textAlign: 'center' },
    today: { color: colors.tone.accent.fg, fontWeight: '700' },
    dayCell: { flex: 1, paddingHorizontal: 1, alignItems: 'stretch' },
    cell: { minHeight: MIN_TOUCH_TARGET, borderRadius: radii.xs, alignItems: 'center', justifyContent: 'center', paddingVertical: space.xxs },
    cellText: { ...typeScale.micro, fontSize: 10, lineHeight: 13 },
    cellToDecide: { borderWidth: 2, borderColor: colors.tone.danger.fg },
    past: { opacity: 0.55 },
    changedDot: { position: 'absolute', top: 2, right: 2, width: 5, height: 5, borderRadius: 3, backgroundColor: colors.tone.accent.fg },
    legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg, rowGap: space.xs },
    legendItem: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
    legendText: { ...typeScale.label, color: colors.text.secondary },
    legendBox: { minWidth: 28, height: 20, borderRadius: radii.xs, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.xxs },
    legendBoxText: { ...typeScale.micro, fontSize: 10 },
    legendDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.tone.accent.fg },
});
