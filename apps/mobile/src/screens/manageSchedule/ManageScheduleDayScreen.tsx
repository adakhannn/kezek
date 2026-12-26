import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NO_SCHEDULE_CONFLICTS } from '@shared-client/scheduleConflicts';
import { teamCellState, teamDayEditable } from '@shared-client/teamWeek';

import { refreshBookingsToDecide } from '../../components/bookingsToDecide';
import Button from '../../components/ui/Button';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import FormField from '../../components/ui/FormField';
import Screen from '../../components/ui/Screen';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useLanguage } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';
import { isoWeekdayOfYmd } from '../../utils/businessWeek';
import { cancelTimeOff, endTimeOffEarly, fetchBranchSchedule, fetchScheduleContext, fetchScheduleSnapshot, fetchTimeOff, publishSchedule, resetScheduleDay } from '../manageStaff/api';
import DayHoursFields from '../manageStaff/DayHoursFields';
import { staffErrorMessage } from '../manageStaff/errors';
import { branchFit, branchHoursOn, canEndTimeOffEarly, rangesText } from '../manageStaff/explicitSchedule';
import { staffQueryKeys } from '../manageStaff/queryKeys';
import ScheduleConflictList, { scheduleConflictsOf } from '../manageStaff/ScheduleConflictList';
import type { EffectiveDay, TimeOff, TimeRange } from '../manageStaff/types';
import { DateStepper, OptionList, dmy, ui } from '../manageStaff/ui';
import { useCloseDays } from '../manageStaff/useCloseDays';
import { WEEKDAY_KEYS, useCellStatus } from './ManageScheduleScreen';

type Navigation = NativeStackNavigationProp<RootStackParamList, 'ManageScheduleDay'>;
type Mode = 'work' | 'off' | 'reset';
type DayState = { revision: number; today: string; timezone: string; day: EffectiveDay; absence: TimeOff | null };

const errorCode = (error: unknown) => (error as { details?: { error?: string } } | null)?.details?.error;

async function readDay(bizId: string, staffId: string, date: string): Promise<DayState | null> {
    const snapshot = await fetchScheduleSnapshot(bizId, staffId, date);
    const day = snapshot.days.find((item) => item.date === date);
    if (!day) return null;
    let absence: TimeOff | null = null;
    if (day.source === 'absence') {
        const { items } = await fetchTimeOff(bizId, staffId);
        absence = items.find((item) => !item.cancelled_at && item.date_from <= date && item.date_to >= date) ?? null;
    }
    return { revision: snapshot.revision, today: snapshot.today, timezone: snapshot.timezone, day, absence };
}

/**
 * The day card of «График» (the website's DayEditDialog): one date of one master. «Работает» with the hours, «Не работает»
 * (an absence of one or more days: bookings on them are listed, and the days can be closed at once and decided later) or
 * «Вернуть обычный график» for a day changed by hand. A day the master is away shows the absence: before it starts it is undone
 * whole, once begun it can end today («Выйти раньше»). The regular week never changes here.
 */
export default function ManageScheduleDayScreen() {
    const navigation = useNavigation<Navigation>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageScheduleDay'>>();
    const { bizId, staffId, date } = params;
    const { t } = useLanguage();
    const status = useCellStatus();
    const query = useQuery({ queryKey: staffQueryKeys.scheduleDay(bizId, staffId, date), queryFn: () => readDay(bizId, staffId, date), gcTime: 0 });
    const state = query.data;
    const title = `${params.staffName ?? ''}${params.staffName ? ' · ' : ''}${t(WEEKDAY_KEYS[isoWeekdayOfYmd(date)])} ${dmy(date)}`;

    return (
        <Screen keyboard testID="manage-schedule-day">
            <View style={styles.header}>
                <Text style={styles.title}>{title}</Text>
                <Text style={ui.muted}>{t('teamSchedule.cardHint')}</Text>
                {state ? <Text style={ui.text}>{t('teamSchedule.now', { status: status({ ...state.day, tz: state.day.tz }) })}</Text> : null}
            </View>
            {query.isLoading ? <SkeletonCard lines={4} /> : null}
            {query.isError || (query.isSuccess && !state) ? (
                <ErrorState compact title={t('manageStaff.scheduleForm.dayLoadError')}
                    message={query.error ? staffErrorMessage(query.error, t('manageStaff.scheduleForm.loadError'), t) : undefined}
                    retryLabel={t('manageStaff.scheduleForm.retry')} onRetry={() => void query.refetch()} />
            ) : null}
            {state ? (
                !teamDayEditable(state.day, state.today) ? (
                    <FeedbackBanner variant="info" message={t('teamSchedule.dayReadOnly')} compact />
                ) : state.day.source === 'absence' ? (
                    <AbsenceCard state={state} onDone={(notice) => navigation.popTo('ManageSchedule', { bizId, bizName: params.bizName, tz: params.tz, notice })} onReload={() => void query.refetch()} />
                ) : (
                    <DayForm state={state} onDone={(notice) => navigation.popTo('ManageSchedule', { bizId, bizName: params.bizName, tz: params.tz, notice })} onReload={() => void query.refetch()} />
                )
            ) : null}
        </Screen>
    );
}

function DayForm({ state, onDone, onReload }: { state: DayState; onDone: (notice: string) => void; onReload: () => void }) {
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageScheduleDay'>>();
    const { bizId, staffId, date } = params;
    const { t } = useLanguage();
    const navigation = useNavigation<Navigation>();
    const { confirm } = useConfirm();
    const closeDays = useCloseDays(bizId, staffId);
    const working = teamCellState(state.day) === 'works';
    const [mode, setMode] = useState<Mode>('work');
    // The branches of «Работает» (the website's select): the same read as the master's schedule screen.
    const context = useQuery({ queryKey: staffQueryKeys.schedule(bizId, staffId), queryFn: () => fetchScheduleContext(bizId, staffId) });
    const branches = context.data?.branches ?? [];
    const [chosenBranch, setChosenBranch] = useState('');
    const branchId = chosenBranch || state.day.branch_id || context.data?.staff.branch_id || params.branchId || '';
    // The branch hours of that weekday (the website's dialog): the start for a day off, and a warning when the branch is closed.
    const branchHours = useQuery({ queryKey: staffQueryKeys.branchHours(bizId, branchId), queryFn: () => fetchBranchSchedule(bizId, branchId), enabled: !!branchId });
    const refetchBranchHours = branchHours.refetch;
    // Back from the branch page its new hours are read again.
    useFocusEffect(useCallback(() => { if (branchId) void refetchBranchHours(); }, [branchId, refetchBranchHours]));
    const branchOpen = branchHours.data ? branchHoursOn(branchHours.data, isoWeekdayOfYmd(date)) : null;
    const [chosenIntervals, setIntervals] = useState<TimeRange[] | null>(working ? state.day.intervals : null);
    const intervals = chosenIntervals ?? (branchOpen?.length ? branchOpen : [{ start: '10:00', end: '19:00' }]);
    const [breaks, setBreaks] = useState<TimeRange[]>(working ? state.day.breaks : []);
    const [to, setTo] = useState(date);
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [stale, setStale] = useState(false);
    const [conflicts, setConflicts] = useState(NO_SCHEDULE_CONFLICTS);
    const clear = () => { setError(''); setStale(false); setConflicts(NO_SCHEDULE_CONFLICTS); };
    const failed = (cause: unknown, fallback: Parameters<typeof t>[0]) => {
        setConflicts(scheduleConflictsOf(cause));
        setStale(errorCode(cause) === 'SCHEDULE_STALE');
        setError(errorCode(cause) === 'SCHEDULE_WEEK_REQUIRED' ? t('manageStaff.scheduleForm.weekRequired') : staffErrorMessage(cause, t(fallback), t));
    };
    const modes: { value: Mode; label: string }[] = [
        { value: 'work', label: t('teamSchedule.modeWork') },
        { value: 'off', label: t('teamSchedule.modeOff') },
        ...(state.day.source === 'day' ? [{ value: 'reset' as const, label: t('manageStaff.scheduleForm.resetDay') }] : []),
    ];

    const saveWork = async () => {
        if (!intervals.length) { setError(t('manageStaff.scheduleForm.timesRequired')); return; }
        if ([...intervals, ...breaks].some((range) => !range.start || !range.end)) { setError(t('manageStaff.scheduleForm.timesRequired')); return; }
        if (!branchId) { setError(t('manageStaff.scheduleForm.saveError')); return; }
        const fit = branchOpen ? branchFit(branchOpen, { intervals, breaks }) : 'ok';
        if (branchOpen && fit !== 'ok') {
            setError(fit === 'closed' ? t('teamSchedule.branchClosed') : t('manageStaff.scheduleForm.outsideBranch', { hours: rangesText(branchOpen) }));
            return;
        }
        setBusy(true);
        try {
            await publishSchedule(bizId, staffId, { kind: 'day', from: date, branchId, expectedRevision: state.revision, days: { day: { intervals, breaks } } });
            onDone(t('manageStaff.scheduleForm.daySaved', { date: dmy(date) }));
        } catch (cause) { failed(cause, 'manageStaff.scheduleForm.saveError'); } finally { setBusy(false); }
    };

    const saveOff = async (closeWithBookings = false) => {
        if (to < date) { setError(t('manageStaff.scheduleForm.absenceInvalid')); return; }
        setBusy(true);
        try {
            const left = await closeDays({ from: date, to, reason: reason.trim() }, closeWithBookings);
            onDone(left ? t('manageStaff.scheduleForm.closedLater', { count: left })
                : to > date ? t('teamSchedule.offRangeSaved', { from: dmy(date), to: dmy(to) }) : t('teamSchedule.offSaved', { date: dmy(date) }));
        } catch (cause) { failed(cause, 'manageStaff.scheduleForm.absenceSaveError'); } finally { setBusy(false); }
    };

    const reset = async () => {
        const accepted = await confirm({
            title: t('manageStaff.scheduleForm.resetDay'),
            message: t('manageStaff.scheduleForm.resetReview', { date: dmy(date) }),
            confirmLabel: t('manageStaff.scheduleForm.resetConfirm'),
            cancelLabel: t('manageStaff.common.cancel'),
        });
        if (!accepted) return;
        setBusy(true);
        try {
            await resetScheduleDay(bizId, staffId, date, state.revision);
            onDone(t('manageStaff.scheduleForm.dayResetSaved', { date: dmy(date) }));
        } catch (cause) { failed(cause, 'manageStaff.scheduleForm.saveError'); } finally { setBusy(false); }
    };

    const save = () => { clear(); void (mode === 'work' ? saveWork() : mode === 'off' ? saveOff() : reset()); };

    return (
        <View style={styles.body}>
            <OptionList options={modes} value={mode} onChange={(value) => { setMode(value); clear(); }} disabled={busy} card testID="day-card-mode" />
            {mode === 'work' ? (
                <View style={ui.card}>
                    {branches.length > 1 ? (
                        <>
                            <Text style={ui.label}>{t('manageStaff.scheduleForm.branch')}</Text>
                            <OptionList options={branches.map((branch) => ({ value: branch.id, label: branch.name }))} value={branchId}
                                onChange={(value) => { setChosenBranch(value); clear(); }} disabled={busy} testID="day-card-branch" />
                            <View style={ui.hairline} />
                        </>
                    ) : null}
                    {branchOpen?.length === 0 ? (
                        <FeedbackBanner variant="warning" compact message={t('teamSchedule.branchClosed')}
                            action={<Button title={t('teamSchedule.branchHoursOpen')} size="sm" variant="outline" disabled={busy}
                                onPress={() => navigation.navigate('ManageBranchSchedule', { bizId, bizName: params.bizName, branchId })} />} />
                    ) : branchOpen ? (
                        <Text style={ui.muted}>{t('teamSchedule.branchOpen', { hours: rangesText(branchOpen) })}</Text>
                    ) : null}
                    <DayHoursFields day={{ intervals, breaks }} name={t('teamSchedule.modeWork')} disabled={busy}
                        onChange={(next) => { setIntervals(next.intervals); setBreaks(next.breaks); clear(); }} />
                </View>
            ) : null}
            {mode === 'off' ? (
                <View style={ui.card}>
                    <DateStepper label={t('manageStaff.scheduleForm.absenceTo')} value={to} min={date} disabled={busy} onChange={(value) => { setTo(value); clear(); }} />
                    <FormField label={t('manageStaff.scheduleForm.absenceReason')} value={reason} maxLength={240} editable={!busy}
                        onChangeText={(value) => { setReason(value); clear(); }} />
                    <Text style={ui.muted}>{t('teamSchedule.offHint')}</Text>
                </View>
            ) : null}
            {error ? (
                <FeedbackBanner variant="danger" message={conflicts.total && mode === 'off' ? t('manageStaff.scheduleForm.closeLaterTitle') : error} compact
                    action={stale ? <Button title={t('manageStaff.form.refresh')} size="sm" variant="outline" onPress={() => { clear(); onReload(); }} /> : undefined} />
            ) : null}
            <ScheduleConflictList bizId={bizId} conflicts={conflicts} timezone={state.timezone} busy={busy}
                onCloseLater={mode === 'off' ? () => { clear(); void saveOff(true); } : undefined} />
            <Button title={t('manageStaff.scheduleForm.saveDay')} onPress={save} disabled={busy} loading={busy} fullWidth testID="day-card-save" />
        </View>
    );
}

function AbsenceCard({ state, onDone, onReload }: { state: DayState; onDone: (notice: string) => void; onReload: () => void }) {
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageScheduleDay'>>();
    const { bizId, staffId } = params;
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const queryClient = useQueryClient();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [conflicts, setConflicts] = useState(NO_SCHEDULE_CONFLICTS);
    const item = state.absence;
    if (!item) {
        return <ErrorState compact title={t('manageStaff.scheduleForm.absenceLoadError')} retryLabel={t('manageStaff.scheduleForm.retry')} onRetry={onReload} />;
    }
    const period = t('teamSchedule.absencePeriod', { from: dmy(item.date_from), to: dmy(item.date_to) });
    const run = async (action: () => Promise<void>, notice: string) => {
        setBusy(true); setError(''); setConflicts(NO_SCHEDULE_CONFLICTS);
        try {
            await action();
            refreshBookingsToDecide(queryClient);
            onDone(notice);
        } catch (cause) {
            setConflicts(scheduleConflictsOf(cause));
            setError(staffErrorMessage(cause, t('manageStaff.scheduleForm.absenceSaveError'), t));
        } finally { setBusy(false); }
    };
    const undo = async () => {
        const accepted = await confirm({
            title: t('manageStaff.scheduleForm.resetDay'),
            message: item.date_to > item.date_from ? t('teamSchedule.absenceWhole', { from: dmy(item.date_from), to: dmy(item.date_to) }) : period,
            confirmLabel: t('manageStaff.scheduleForm.resetConfirm'),
            cancelLabel: t('manageStaff.scheduleForm.absenceBack'),
        });
        if (accepted) await run(() => cancelTimeOff(bizId, staffId, item.id), t('manageStaff.scheduleForm.absenceCancelled'));
    };
    const endEarly = async () => {
        const accepted = await confirm({
            title: t('manageStaff.scheduleForm.absenceEndEarly'),
            message: `${period}. ${t('manageStaff.scheduleForm.absenceEndEarlyReview')}`,
            confirmLabel: t('manageStaff.scheduleForm.absenceEndEarlyConfirm'),
            cancelLabel: t('manageStaff.scheduleForm.absenceBack'),
        });
        if (accepted) await run(() => endTimeOffEarly(bizId, staffId, item.id), t('manageStaff.scheduleForm.absenceEndedEarly'));
    };
    return (
        <View style={styles.body} testID="day-card-absence">
            <View style={ui.card}>
                <Text style={ui.strong}>{period}</Text>
                {item.reason ? <Text style={ui.muted}>{item.reason}</Text> : null}
            </View>
            {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
            <ScheduleConflictList bizId={bizId} conflicts={conflicts} timezone={state.timezone} busy={busy} />
            {item.date_from >= state.today ? (
                <Button title={t('manageStaff.scheduleForm.resetDay')} onPress={() => void undo()} disabled={busy} loading={busy} variant="outline" fullWidth testID="day-card-undo" />
            ) : canEndTimeOffEarly(item, state.today) ? (
                <Button title={t('manageStaff.scheduleForm.absenceEndEarly')} onPress={() => void endEarly()} disabled={busy} loading={busy} variant="outline" fullWidth testID="day-card-end-early" />
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    header: { gap: space.xs },
    title: { ...typeScale.headline, color: colors.text.primary },
    body: { gap: space.md },
});
