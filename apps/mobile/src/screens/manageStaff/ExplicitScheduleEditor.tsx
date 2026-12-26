import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { closedDayText } from '@shared-client/branchClosures';
import { NO_SCHEDULE_CONFLICTS } from '@shared-client/scheduleConflicts';
import {
    CYCLE_MAX_LENGTH, CYCLE_MIN_LENGTH, CYCLE_PRESETS, cycleDaysFrom, cyclePresetOf, cyclePreview, cycleSaveFrom, cycleWorkCount,
    presetCycleDays, resizeCycle, type CyclePreset,
} from '@shared-client/scheduleCycle';

import { refreshBookingsToDecide } from '../../components/bookingsToDecide';
import SegmentedTabs from '../../components/SegmentedTabs';
import { StatusPill } from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import FormField from '../../components/ui/FormField';
import Section from '../../components/ui/Section';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { layout, radii, space, typeScale } from '../../constants/theme';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useLanguage } from '../../i18n';
import { isoWeekdayOfYmd } from '../../utils/businessWeek';
import {
    cancelTimeOff,
    endTimeOffEarly,
    fetchBranchSchedule,
    fetchScheduleSnapshot,
    fetchTimeOff,
    publishSchedule,
    resetScheduleDay,
} from './api';
import { staffErrorMessage } from './errors';
import {
    canEndTimeOffEarly, hasWorkingDays, ISO_DAY_KEYS, lostWorkDays, rangesText, sameDays, shiftYmd, validPublishSchedule, validTimeOff, weekFromBranchHours, weekInWords,
} from './explicitSchedule';
import ScheduleConflictList, { scheduleConflictsOf } from './ScheduleConflictList';
import type { ScheduleDayPlan, ScheduleSnapshot, TimeOff, TimeRange } from './types';
import { Badge, DateStepper, OptionList, TimeField, dmy, ui } from './ui';
import { useCloseDays } from './useCloseDays';
import { useScheduleDraft, type CycleDraft, type ScheduleBase } from './useScheduleDraft';

const isStale = (error: unknown) => (error as { details?: { error?: string } } | null)?.details?.error === 'SCHEDULE_STALE';

type Notice = { variant: 'success' | 'info' | 'danger'; message: string; stale?: boolean };

const CYCLE_PREVIEW_DAYS = 14;

/** The hours a new cycle starts from: the first filled working day, else empty times to fill in. */
function cycleTemplate(days: Record<string, ScheduleDayPlan>): ScheduleDayPlan {
    const day = Object.keys(days).sort((a, b) => Number(a) - Number(b)).map((key) => days[key])
        .find((value) => value.intervals.length && value.intervals.every((range) => range.start && range.end));
    return day ? { intervals: day.intervals.map((range) => ({ ...range })), breaks: day.breaks.map((range) => ({ ...range })) }
        : { intervals: [{ start: '', end: '' }], breaks: [] };
}

/**
 * The website's ScheduleEditor: the published
 * schedule two weeks at a time, then the regular week or one day to change. The regular schedule is
 * «По дням недели» or «Сменный» (2/2, 3/3, an own cycle from its first day). The form opens with the
 * schedule in force and cannot be saved until it is read; saving asks once and names the days that
 * stop being working days; the first week of a master, offered with the hours of the branch, is saved
 * without one: there is nothing to lose. "Reset day" returns a date to the regular week. The server
 * validates and checks bookings.
 */
export function ExplicitScheduleEditor({ bizId, staffId, branches, homeBranchId, onSaved }: {
    bizId: string;
    staffId: string;
    branches: { id: string; name: string }[];
    homeBranchId: string;
    /** The regular week was saved. */
    onSaved?: () => void;
}) {
    const { t, locale } = useLanguage();
    const { confirm } = useConfirm();
    const [from, setFrom] = useState<string | null>(null);
    const [snapshot, setSnapshot] = useState<ScheduleSnapshot | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const sequence = useRef(0);

    const [kind, setKind] = useState<'week' | 'day'>('week');
    const [draftFrom, setDraftFrom] = useState('');
    const [saving, setSaving] = useState(false);
    const [notice, setNotice] = useState<Notice | null>(null);
    const [conflicts, setConflicts] = useState(NO_SCHEDULE_CONFLICTS);
    const closeDays = useCloseDays(bizId, staffId);

    const refresh = useCallback(async () => {
        const requestId = ++sequence.current;
        setLoading(true);
        setLoadError('');
        try {
            const next = await fetchScheduleSnapshot(bizId, staffId, from);
            if (requestId === sequence.current) setSnapshot(next);
        } catch (error) {
            if (requestId === sequence.current) setLoadError(staffErrorMessage(error, t('manageStaff.scheduleForm.loadError'), t));
        } finally {
            if (requestId === sequence.current) setLoading(false);
        }
    }, [bizId, staffId, from, t]);

    useEffect(() => { void refresh(); }, [refresh]);
    useEffect(() => { if (snapshot && !draftFrom) setDraftFrom(snapshot.today); }, [snapshot, draftFrom]);

    const draft = useScheduleDraft({
        bizId,
        staffId,
        kind,
        date: kind === 'week' ? snapshot?.today ?? null : draftFrom || null,
        start: draftFrom,
        branchIds: branches.map((branch) => branch.id),
        homeBranchId,
    });
    const { base, days, setDays, branchId, setBranchId, mode, cycle } = draft;
    const cycleMode = kind === 'week' && mode === 'cycle' && !!cycle;
    // «Свой цикл» stays chosen even while its days happen to look like 2/2.
    const [customChosen, setCustomChosen] = useState(false);
    const preset: CyclePreset = cycle ? (customChosen ? 'custom' : cyclePresetOf(cycle.days, cycle.length)) : '2/2';

    const clearMessages = () => { setNotice(null); setConflicts(NO_SCHEDULE_CONFLICTS); };
    const changeDay = (key: string, value: ScheduleDayPlan) => {
        if (cycleMode) draft.setCycle((current) => (current ? { ...current, days: { ...current.days, [key]: value } } : current));
        else setDays((current) => ({ ...current, [key]: value }));
        clearMessages();
    };
    /** A cycle's first day decides the date it is saved from: that day, or today when it is past. */
    const changeCycle = (next: CycleDraft) => {
        draft.setCycle(next);
        if (snapshot) setDraftFrom(cycleSaveFrom(next.start, snapshot.today));
        clearMessages();
    };
    const switchMode = (next: 'week' | 'cycle') => {
        if (saving || next === mode || !snapshot) return;
        draft.setMode(next);
        clearMessages();
        if (next === 'cycle') changeCycle(cycle ?? { length: 4, start: draftFrom || snapshot.today, days: presetCycleDays(2, 2, cycleTemplate(days)) });
        else setDraftFrom(snapshot.today);
    };
    const choosePreset = (next: CyclePreset) => {
        if (!cycle) return;
        setCustomChosen(next === 'custom');
        if (next === 'custom') return;
        const { work, off } = CYCLE_PRESETS[next];
        changeCycle({ ...cycle, length: work + off, days: presetCycleDays(work, off, cycleTemplate(cycle.days)) });
    };
    const resize = (length: number) => {
        if (cycle && length >= CYCLE_MIN_LENGTH && length <= CYCLE_MAX_LENGTH) changeCycle({ ...cycle, length, days: resizeCycle(cycle.days, length) });
    };
    const cycleDayName = (key: string) => t('manageStaff.scheduleCycle.day', { n: key });
    const cycleSummary = (value: CycleDraft) => {
        const kindOf = cyclePresetOf(value.days, value.length);
        const hours = Object.values(value.days).find((day) => day.intervals.length);
        return [
            kindOf === 'custom'
                ? t('manageStaff.scheduleCycle.summaryCustom', { work: cycleWorkCount(value.days, value.length), count: value.length })
                : t('manageStaff.scheduleCycle.summaryPreset', { preset: kindOf }),
            hours ? rangesText(hours.intervals) : '',
        ].filter(Boolean).join(' ');
    };
    const moveTo = (date: string) => { setDraftFrom(date); if (kind === 'week') draft.showWeekOn(date); clearMessages(); };
    const nextPlanned = kind === 'week' ? draft.planned.find((week) => !!week.from && week.from > draftFrom) : undefined;
    const overridden = nextPlanned?.from ? t('manageStaff.scheduleForm.plannedOverrides', { date: dmy(nextPlanned.from) }) : '';
    const reloadAll = async () => { clearMessages(); await Promise.all([refresh(), draft.reload()]); };
    const failed = (error: unknown) => {
        setConflicts(scheduleConflictsOf(error));
        setNotice({ variant: 'danger', message: staffErrorMessage(error, t('manageStaff.scheduleForm.saveError'), t), stale: isStale(error) });
    };

    const fillFromBranch = async () => {
        setSaving(true); clearMessages();
        try {
            const rows = await fetchBranchSchedule(bizId, branchId);
            if (!rows.length) throw new Error(t('manageStaff.scheduleForm.noBranchHours'));
            setDays(weekFromBranchHours(rows));
            setNotice({ variant: 'info', message: t('manageStaff.scheduleForm.branchFilled') });
        } catch (error) {
            setNotice({ variant: 'danger', message: staffErrorMessage(error, t('manageStaff.scheduleForm.branchHoursLoadError'), t) });
        } finally { setSaving(false); }
    };

    /** One question before saving; a save that takes working days away names them. */
    const confirmSave = (): Promise<boolean> => {
        if (!base) return Promise.resolve(false);
        const confirmLabel = t(kind === 'week' ? 'manageStaff.scheduleForm.saveWeek' : 'manageStaff.scheduleForm.saveDay');
        const cancelLabel = t('manageStaff.common.cancel');
        if (cycleMode && cycle) {
            const empty = cycleWorkCount(cycle.days, cycle.length) === 0;
            return confirm({
                title: t(empty ? 'manageStaff.scheduleForm.weekEmptyTitle' : 'manageStaff.scheduleCycle.confirmTitle'),
                message: [
                    empty ? t('manageStaff.scheduleForm.weekEmptyText') : '',
                    t('manageStaff.scheduleCycle.confirmText', { count: cycle.length, start: dmy(cycle.start), date: dmy(draftFrom) }),
                    overridden,
                ].filter(Boolean).join('\n\n'),
                confirmLabel,
                cancelLabel,
                variant: empty ? 'danger' : 'default',
            });
        }
        const lost = base.cycle ? [] : lostWorkDays(base.days, days);
        if (kind === 'day') {
            if (!lost.length) return Promise.resolve(true);
            return confirm({
                title: t('manageStaff.scheduleForm.dayOffConfirmTitle', { date: dmy(draftFrom) }),
                message: t('manageStaff.scheduleForm.dayOffConfirmText'),
                confirmLabel,
                cancelLabel,
                variant: 'danger',
            });
        }
        const empty = !hasWorkingDays(days);
        if (draft.first && !empty) return Promise.resolve(true);
        return confirm({
            title: t(empty ? 'manageStaff.scheduleForm.weekEmptyTitle' : lost.length ? 'manageStaff.scheduleForm.weekLosesTitle' : 'manageStaff.scheduleForm.weekConfirmTitle'),
            message: [
                empty ? t('manageStaff.scheduleForm.weekEmptyText') : '',
                lost.length ? t('manageStaff.scheduleForm.weekLosesText', { days: lost.map((key) => t(ISO_DAY_KEYS[key])).join(', ') }) : '',
                t('manageStaff.scheduleForm.weekConfirmText', { date: dmy(draftFrom) }),
                overridden,
            ].filter(Boolean).join('\n\n'),
            confirmLabel,
            cancelLabel,
            variant: empty || lost.length ? 'danger' : 'default',
        });
    };

    const save = async () => {
        if (!snapshot || !base) return;
        clearMessages();
        const body = cycleMode && cycle
            ? { kind, from: draftFrom, branchId, expectedRevision: base.revision, days: cycleDaysFrom(cycle.days, cycle.length, cycle.start, draftFrom), cycleLength: cycle.length }
            : { kind, from: draftFrom, branchId, expectedRevision: base.revision, days };
        if (Object.values(body.days).some((day) => [...day.intervals, ...day.breaks].some((range) => !range.start || !range.end))) {
            setNotice({ variant: 'danger', message: t('manageStaff.scheduleForm.timesRequired') });
            return;
        }
        if (!validPublishSchedule(body)) { setNotice({ variant: 'danger', message: t('manageStaff.scheduling.invalid') }); return; }
        if (draftFrom < snapshot.today) { setNotice({ variant: 'danger', message: t('manageStaff.scheduleForm.pastError') }); return; }
        if (!await confirmSave()) return;
        setSaving(true);
        try {
            await publishSchedule(bizId, staffId, body);
            // Back to today's week, read again: the saved one is now either it or in the planned list.
            if (kind === 'week') moveTo(snapshot.today);
            await Promise.all([refresh(), draft.reload()]);
            const saved = kind === 'day' ? 'manageStaff.scheduleForm.daySaved'
                : draftFrom > snapshot.today ? 'manageStaff.scheduleForm.weekSavedFrom' : 'manageStaff.scheduleForm.weekSaved';
            setNotice({ variant: 'success', message: t(saved, { date: dmy(draftFrom) }) });
            if (kind === 'week') onSaved?.();
        } catch (error) {
            failed(error);
        } finally { setSaving(false); }
    };

    /** «Закрыть и решить позже» for the chosen date: the day closes as an absence, the bookings wait in «Нужно решить». */
    const closeDayLater = async () => {
        setSaving(true);
        try {
            const left = await closeDays({ from: draftFrom, to: draftFrom, reason: '' }, true);
            clearMessages();
            await Promise.all([refresh(), draft.reload()]);
            setNotice({ variant: 'success', message: left ? t('manageStaff.scheduleForm.closedLater', { count: left }) : t('manageStaff.scheduleForm.daySaved', { date: dmy(draftFrom) }) });
        } catch (error) {
            failed(error);
        } finally { setSaving(false); }
    };

    const resetDay = async () => {
        if (!snapshot || !base) return;
        clearMessages();
        const accepted = await confirm({
            title: t('manageStaff.scheduleForm.resetDay'),
            message: t('manageStaff.scheduleForm.resetReview', { date: dmy(draftFrom) }),
            confirmLabel: t('manageStaff.scheduleForm.resetConfirm'),
            cancelLabel: t('manageStaff.common.cancel'),
        });
        if (!accepted) return;
        setSaving(true);
        try {
            await resetScheduleDay(bizId, staffId, draftFrom, base.revision);
            await Promise.all([refresh(), draft.reload()]);
            setNotice({ variant: 'success', message: t('manageStaff.scheduleForm.dayResetSaved', { date: dmy(draftFrom) }) });
        } catch (error) {
            const code = (error as { details?: { error?: string } } | null)?.details?.error;
            if (code === 'SCHEDULE_WEEK_REQUIRED') setNotice({ variant: 'danger', message: t('manageStaff.scheduleForm.weekRequired') });
            else failed(error);
        } finally { setSaving(false); }
    };

    if (loading && !snapshot) {
        return (
            <View style={styles.root}>
                <SkeletonCard lines={4} />
                <SkeletonCard lines={3} />
            </View>
        );
    }

    const busy = saving || loading;
    const canCloseLater = conflicts.total > 0 && kind === 'day' && !hasWorkingDays(days) && base?.source !== 'absence';
    const branchName = (id: string | null) => branches.find((branch) => branch.id === id)?.name || t('manageStaff.scheduleForm.branchUnavailable');
    const allEmpty = snapshot?.days.every((day) => day.source === 'unconfigured');
    const offered = kind === 'week' && mode === 'week' && draft.offer !== null && sameDays(days, draft.offer);
    const weekSummary = (week: ScheduleBase) => [
        ...(week.cycle ? [cycleSummary(week.cycle)] : weekInWords(week.days, t)),
        ...(week.branchId === homeBranchId ? [] : [branchName(week.branchId)]),
    ].join(' · ');
    const firstDay = snapshot ? snapshot.days[0]?.date || snapshot.today : '';
    const lastDay = snapshot ? snapshot.days[snapshot.days.length - 1]?.date || firstDay : '';

    return (
        <View style={styles.root}>
            {loadError ? (
                <ErrorState compact title={loadError} retryLabel={t('manageStaff.scheduleForm.retry')} onRetry={() => void refresh()} />
            ) : null}

            {/* Nothing is set from today on: two empty weeks would only push the form down. */}
            {snapshot && !(allEmpty && from === null) ? (
                <Section
                    title={t('manageStaff.form.currentSchedule')}
                    caption={t('manageStaff.scheduleForm.breakHint')}
                    actionLabel={t('manageStaff.form.refresh')}
                    onAction={() => { if (!busy) void reloadAll(); }}
                >
                    <View style={styles.pager}>
                        <Pressable
                            onPress={() => setFrom(shiftYmd(firstDay, -14))}
                            disabled={busy}
                            accessibilityRole="button"
                            accessibilityLabel={t('manageStaff.scheduling.previous')}
                            style={({ pressed }) => [styles.pagerButton, pressed ? ui.pressed : null, busy ? ui.disabled : null]}
                        >
                            <Ionicons name="chevron-back" size={20} color={colors.text.primary} />
                        </Pressable>
                        <Text style={styles.pagerLabel} numberOfLines={1} accessibilityLiveRegion="polite">
                            {dmy(firstDay)} — {dmy(lastDay)}
                        </Text>
                        <Pressable
                            onPress={() => setFrom(snapshot.today)}
                            disabled={busy}
                            accessibilityRole="button"
                            style={({ pressed }) => [styles.pagerToday, pressed ? ui.pressed : null, busy ? ui.disabled : null]}
                        >
                            <Text style={styles.pagerTodayText}>{t('manageStaff.scheduling.today')}</Text>
                        </Pressable>
                        <Pressable
                            onPress={() => setFrom(shiftYmd(firstDay, 14))}
                            disabled={busy}
                            accessibilityRole="button"
                            accessibilityLabel={t('manageStaff.scheduling.next')}
                            style={({ pressed }) => [styles.pagerButton, pressed ? ui.pressed : null, busy ? ui.disabled : null]}
                        >
                            <Ionicons name="chevron-forward" size={20} color={colors.text.primary} />
                        </Pressable>
                    </View>
                    {allEmpty ? (
                        <FeedbackBanner variant="info" title={t('manageStaff.scheduleForm.emptyTitle')} message={t('manageStaff.scheduleForm.emptyHint')} compact />
                    ) : (
                    <View style={styles.list}>
                        {snapshot.days.map((day, index) => {
                            const working = day.intervals.length > 0;
                            return (
                                <View key={day.date}>
                                    {index > 0 ? <View style={ui.hairline} /> : null}
                                    <View style={styles.snapshotRow}>
                                        <View style={styles.snapshotDate}>
                                            <Text style={ui.strong}>{dmy(day.date).slice(0, 5)}</Text>
                                            <Text style={ui.muted} numberOfLines={1}>{t(ISO_DAY_KEYS[String(isoWeekdayOfYmd(day.date))])}</Text>
                                        </View>
                                        <View style={styles.snapshotBody}>
                                            {working ? (
                                                <>
                                                    <Text style={ui.text}>{rangesText(day.intervals)}</Text>
                                                    {day.breaks.length ? <Text style={ui.muted}>{t('manageStaff.scheduling.breaks')}: {rangesText(day.breaks)}</Text> : null}
                                                    <Text style={ui.muted} numberOfLines={1}>{branchName(day.branch_id)}</Text>
                                                </>
                                            ) : day.branch_closed ? (
                                                <>
                                                    <Text style={ui.muted}>{t('branchClosed.short')}</Text>
                                                    {day.branch_closed_until && day.branch_closed_until > day.date ? (
                                                        <Text style={ui.muted}>
                                                            {closedDayText({ until: day.branch_closed_until, note: null }, day.date, snapshot.today, locale, t)}
                                                        </Text>
                                                    ) : null}
                                                    {day.branch_closed_note ? <Text style={ui.muted}>{day.branch_closed_note}</Text> : null}
                                                </>
                                            ) : day.source === 'unconfigured' ? (
                                                <Text style={ui.muted}>{t('manageStaff.scheduleForm.unconfigured')}</Text>
                                            ) : day.source !== 'absence' || day.time_off_kind === 'day_off' ? (
                                                <Text style={ui.muted}>{t('manageStaff.scheduling.off')}</Text>
                                            ) : null}
                                            {day.source === 'day' ? <Text style={ui.muted}>{t('manageStaff.scheduleForm.day')}</Text> : null}
                                        </View>
                                        {day.source === 'absence' && day.time_off_kind !== 'day_off' ? <Badge label={t('manageStaff.scheduleForm.absence')} tone="warning" /> : null}
                                    </View>
                                </View>
                            );
                        })}
                    </View>
                    )}
                </Section>
            ) : null}

            {snapshot ? (
                <Section title={t('manageStaff.scheduleForm.editorTitle')} caption={t('manageStaff.scheduleForm.editorHint')}>
                    {offered ? (
                        <FeedbackBanner
                            variant="info"
                            title={t('manageStaff.scheduleForm.offerTitle', { hours: weekInWords(days, t).join(' · ') })}
                            message={t('manageStaff.scheduleForm.offerText')}
                            action={<Button title={t('manageStaff.scheduleForm.saveWeek')} onPress={() => void save()} loading={saving} disabled={busy} size="sm" testID="schedule-offer-save" />}
                        />
                    ) : null}
                    <SegmentedTabs
                        tabs={(['week', 'day'] as const).map((value) => ({
                            key: value,
                            label: t(value === 'week' ? 'manageStaff.scheduleForm.regularWeek' : 'manageStaff.scheduleForm.specificDay'),
                        }))}
                        value={kind}
                        onChange={(value) => {
                            if (saving || value === kind) return;
                            setKind(value);
                            setDraftFrom(snapshot.today);
                            clearMessages();
                        }}
                    />
                    {kind === 'week' && draft.planned.length > 0 ? (
                        <View style={styles.list}>
                            {draft.planned.map((week, index) => (week.from ? (
                                <View key={week.from} testID={`planned-week-${week.from}`}>
                                    {index > 0 ? <View style={ui.hairline} /> : null}
                                    <View style={styles.planned}>
                                        <Text style={ui.strong}>{t('manageStaff.scheduleForm.plannedTitle', { date: dmy(week.from) })}</Text>
                                        <Text style={ui.muted}>{weekSummary(week)}</Text>
                                        <Button
                                            title={t(base === week ? 'manageStaff.scheduleForm.plannedBack' : 'manageStaff.scheduleForm.plannedOpen')}
                                            onPress={() => moveTo(base === week ? snapshot.today : week.from ?? snapshot.today)}
                                            disabled={busy || draft.dirty}
                                            variant="outline"
                                            size="sm"
                                            style={styles.plannedAction}
                                        />
                                    </View>
                                </View>
                            ) : null))}
                        </View>
                    ) : null}
                    {base?.from ? <FeedbackBanner variant="info" message={t('manageStaff.scheduleForm.plannedEditing', { date: dmy(base.from) })} compact /> : null}
                    <View style={ui.card}>
                        {kind === 'week' && base ? (
                            <>
                                <Text style={ui.label}>{t('manageStaff.scheduleCycle.modeLabel')}</Text>
                                <SegmentedTabs
                                    testID="schedule-mode"
                                    tabs={(['week', 'cycle'] as const).map((value) => ({
                                        key: value,
                                        label: t(value === 'week' ? 'manageStaff.scheduleCycle.modeWeek' : 'manageStaff.scheduleCycle.modeCycle'),
                                    }))}
                                    value={mode}
                                    onChange={switchMode}
                                />
                                <View style={ui.hairline} />
                            </>
                        ) : null}
                        {cycleMode && cycle ? (
                            <>
                                <Text style={ui.label}>{t('manageStaff.scheduleCycle.presetLabel')}</Text>
                                <OptionList
                                    testID="cycle-preset"
                                    options={[
                                        { value: '2/2', label: '2/2', hint: t('manageStaff.scheduleCycle.preset22Hint') },
                                        { value: '3/3', label: '3/3', hint: t('manageStaff.scheduleCycle.preset33Hint') },
                                        { value: 'custom', label: t('manageStaff.scheduleCycle.presetCustom'), hint: t('manageStaff.scheduleCycle.presetCustomHint') },
                                    ]}
                                    value={preset}
                                    onChange={choosePreset}
                                    disabled={saving}
                                />
                                {preset === 'custom' ? (
                                    <View style={styles.lengthRow}>
                                        <Text style={[ui.text, styles.lengthLabel]}>{t('manageStaff.scheduleCycle.length')}</Text>
                                        <Pressable
                                            onPress={() => resize(cycle.length - 1)}
                                            disabled={saving || cycle.length <= CYCLE_MIN_LENGTH}
                                            accessibilityRole="button"
                                            accessibilityLabel={t('manageStaff.scheduleCycle.fewer')}
                                            style={({ pressed }) => [styles.pagerButton, pressed ? ui.pressed : null, cycle.length <= CYCLE_MIN_LENGTH ? ui.disabled : null]}
                                        >
                                            <Ionicons name="remove" size={20} color={colors.text.primary} />
                                        </Pressable>
                                        <Text style={styles.lengthValue} accessibilityLiveRegion="polite">{cycle.length}</Text>
                                        <Pressable
                                            onPress={() => resize(cycle.length + 1)}
                                            disabled={saving || cycle.length >= CYCLE_MAX_LENGTH}
                                            accessibilityRole="button"
                                            accessibilityLabel={t('manageStaff.scheduleCycle.more')}
                                            style={({ pressed }) => [styles.pagerButton, pressed ? ui.pressed : null, cycle.length >= CYCLE_MAX_LENGTH ? ui.disabled : null]}
                                        >
                                            <Ionicons name="add" size={20} color={colors.text.primary} />
                                        </Pressable>
                                    </View>
                                ) : null}
                                <View style={ui.hairline} />
                                <View testID="cycle-start">
                                    <DateStepper
                                        label={t(cycle.days['1']?.intervals.length ? 'manageStaff.scheduleCycle.startWork' : 'manageStaff.scheduleCycle.startDay1')}
                                        value={cycle.start}
                                        onChange={(start) => changeCycle({ ...cycle, start })}
                                        today={snapshot.today}
                                        disabled={saving}
                                    />
                                </View>
                                {cycle.start < snapshot.today ? <Text style={ui.muted}>{t('manageStaff.scheduleCycle.startPast')}</Text> : null}
                            </>
                        ) : draftFrom ? (
                            <DateStepper
                                label={t(kind === 'week' ? 'manageStaff.scheduleForm.effectiveFrom' : 'manageStaff.scheduleForm.date')}
                                value={draftFrom}
                                onChange={moveTo}
                                min={snapshot.today}
                                today={snapshot.today}
                                disabled={saving}
                            />
                        ) : null}
                        {base && branches.length > 1 ? (
                            <>
                                <View style={ui.hairline} />
                                <Text style={ui.label}>{t('manageStaff.scheduleForm.branch')}</Text>
                                <OptionList options={branches.map((branch) => ({ value: branch.id, label: branch.name }))} value={branchId} onChange={(value) => { setBranchId(value); clearMessages(); }} disabled={saving} />
                            </>
                        ) : null}
                    </View>
                    {draft.error ? (
                        <ErrorState
                            compact
                            title={t(kind === 'week' ? 'manageStaff.scheduleForm.weekLoadError' : 'manageStaff.scheduleForm.dayLoadError')}
                            message={t('manageStaff.scheduleForm.notLoadedHint')}
                            retryLabel={t('manageStaff.scheduleForm.retry')}
                            onRetry={() => void draft.reload()}
                        />
                    ) : null}
                    {!base && !draft.error ? <SkeletonCard lines={kind === 'week' ? 7 : 3} /> : null}
                    {base ? (
                        <>
                            {base.source === 'unconfigured' && kind === 'week' && !draft.dirty ? (
                                <FeedbackBanner variant="info" message={t('manageStaff.scheduleForm.weekNotSet')} compact />
                            ) : null}
                            {base.source === 'absence' ? (
                                <FeedbackBanner variant="warning" message={t(base.dayOff ? 'manageStaff.scheduleForm.dayOffWarning' : 'manageStaff.scheduleForm.absenceWarning')} compact />
                            ) : null}
                            {cycleMode ? null : kind === 'week' ? (
                                <View style={styles.tools}>
                                    <Button
                                        title={t('manageStaff.scheduleForm.fillFromBranch')}
                                        onPress={() => void fillFromBranch()}
                                        disabled={saving}
                                        variant="ghost"
                                        size="sm"
                                        leadingIcon={<Ionicons name="copy-outline" size={16} color={colors.text.primary} />}
                                    />
                                </View>
                            ) : (
                                <Button
                                    title={t('manageStaff.scheduleForm.resetDay')}
                                    onPress={() => void resetDay()}
                                    disabled={busy || !!loadError}
                                    variant="outline"
                                    size="sm"
                                />
                            )}
                            {Object.entries(cycleMode && cycle ? cycle.days : days).map(([key, day]) => (
                                <View key={key} style={ui.card} testID={`schedule-edit-${key}`}>
                                    <View style={styles.dayHeader}>
                                        <Text style={styles.dayTitle}>
                                            {key === 'day' ? t('manageStaff.scheduleForm.selectedDay') : cycleMode ? cycleDayName(key) : t(ISO_DAY_KEYS[key])}
                                        </Text>
                                        {!day.intervals.length ? <StatusPill label={t('manageStaff.scheduling.off')} tone="neutral" /> : null}
                                    </View>
                                    <RangesEditor label={t('manageStaff.scheduling.work')} ranges={day.intervals} disabled={saving} onChange={(intervals) => changeDay(key, { intervals, breaks: intervals.length ? day.breaks : [] })} />
                                    {day.intervals.length ? (
                                        <RangesEditor label={t('manageStaff.scheduling.breaks')} ranges={day.breaks} disabled={saving} onChange={(breaks) => changeDay(key, { ...day, breaks })} />
                                    ) : null}
                                </View>
                            ))}
                            {cycleMode && cycle ? (
                                <View style={ui.card} testID="cycle-preview">
                                    <Text style={ui.label}>{t('manageStaff.scheduleCycle.preview')}</Text>
                                    <View style={styles.preview}>
                                        {cyclePreview(cycle.days, cycle.length, cycle.start, draftFrom || snapshot.today, CYCLE_PREVIEW_DAYS).map((cell) => (
                                            <View
                                                key={cell.date}
                                                accessible
                                                accessibilityLabel={`${dmy(cell.date).slice(0, 5)}: ${t(cell.works ? 'manageStaff.scheduleCycle.previewWorks' : 'manageStaff.scheduleCycle.previewOff')}`}
                                                style={[styles.previewCell, cell.works ? styles.previewWork : null]}
                                            >
                                                <Text style={[styles.previewText, cell.works ? styles.previewWorkText : null]}>{dmy(cell.date).slice(0, 2)}</Text>
                                            </View>
                                        ))}
                                    </View>
                                    <Text style={ui.muted}>{t('manageStaff.scheduleCycle.branchNote')}</Text>
                                </View>
                            ) : null}
                        </>
                    ) : null}
                    {draft.dirty && overridden ? <FeedbackBanner variant="warning" message={overridden} compact /> : null}
                    {notice ? (
                        <FeedbackBanner
                            variant={notice.variant}
                            message={canCloseLater ? t('manageStaff.scheduleForm.closeLaterTitle') : notice.message}
                            compact
                            action={notice.stale ? <Button title={t('manageStaff.form.refresh')} size="sm" variant="outline" onPress={() => void reloadAll()} /> : undefined}
                        />
                    ) : null}
                    <ScheduleConflictList bizId={bizId} conflicts={conflicts} timezone={snapshot.timezone} busy={saving}
                        onCloseLater={canCloseLater ? () => void closeDayLater() : undefined} />
                    {base ? (
                        <Button
                            title={t(saving ? 'manageStaff.scheduleForm.save' : kind === 'week' ? 'manageStaff.scheduleForm.saveWeek' : 'manageStaff.scheduleForm.saveDay')}
                            onPress={() => void save()}
                            disabled={busy || !!loadError || (!draft.dirty && !(kind === 'day' && base.source === 'unconfigured'))}
                            loading={saving}
                            fullWidth
                        />
                    ) : null}
                </Section>
            ) : null}

            <TimeOffEditor bizId={bizId} staffId={staffId} timezone={snapshot?.timezone} onChanged={refresh} />
        </View>
    );
}

/** Working hours or breaks of one day: time pairs, removed one by one, up to eight. Also the day card of «График». */
export function RangesEditor({ label, ranges: items, onChange, disabled }: {
    label: string;
    ranges: TimeRange[];
    onChange: (ranges: TimeRange[]) => void;
    disabled?: boolean;
}) {
    const { t } = useLanguage();
    return (
        <View style={styles.ranges}>
            <Text style={ui.label}>{label}</Text>
            {items.map((range, index) => (
                <View key={index} style={ui.row}>
                    <TimeField
                        value={range.start}
                        label={`${label}: ${t('manageStaff.scheduling.start')} ${index + 1}`}
                        disabled={disabled}
                        onChange={(start) => onChange(items.map((item, position) => (position === index ? { ...item, start } : item)))}
                    />
                    <Text style={ui.muted}>–</Text>
                    <TimeField
                        value={range.end}
                        label={`${label}: ${t('manageStaff.scheduling.end')} ${index + 1}`}
                        disabled={disabled}
                        onChange={(end) => onChange(items.map((item, position) => (position === index ? { ...item, end } : item)))}
                    />
                    <Pressable
                        onPress={() => onChange(items.filter((_, position) => position !== index))}
                        disabled={disabled}
                        accessibilityRole="button"
                        accessibilityLabel={`${label}: ${t('manageStaff.scheduling.remove')} ${index + 1}`}
                        style={({ pressed }) => [styles.remove, pressed ? ui.pressed : null, disabled ? ui.disabled : null]}
                    >
                        <Ionicons name="close" size={20} color={colors.tone.danger.fg} />
                    </Pressable>
                </View>
            ))}
            {items.length < 8 ? (
                <Button
                    title={t('manageStaff.scheduling.add')}
                    onPress={() => onChange([...items, { start: '', end: '' }])}
                    disabled={disabled}
                    variant="ghost"
                    size="sm"
                    leadingIcon={<Ionicons name="add" size={16} color={colors.tone.accent.fg} />}
                    textStyle={styles.addText}
                    style={styles.add}
                />
            ) : null}
        </View>
    );
}

/** The website's TimeOffEditor: the staff member's absences, created and cancelled after review. */
function TimeOffEditor({ bizId, staffId, timezone, onChanged }: { bizId: string; staffId: string; timezone?: string; onChanged: () => Promise<unknown> }) {
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const [items, setItems] = useState<TimeOff[]>([]);
    const [today, setToday] = useState('');
    const [from, setFromDate] = useState('');
    const [to, setTo] = useState('');
    const [reason, setReason] = useState('');
    const [review, setReview] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [conflicts, setConflicts] = useState(NO_SCHEDULE_CONFLICTS);
    const [notice, setNotice] = useState('');
    const closeDays = useCloseDays(bizId, staffId);
    const queryClient = useQueryClient();
    const inFlight = useRef(false);

    const load = useCallback(async () => {
        const data = await fetchTimeOff(bizId, staffId);
        setItems(data.items);
        setToday(data.today);
        setFromDate((value) => value || data.today);
        setTo((value) => value || data.today);
    }, [bizId, staffId]);

    useEffect(() => {
        void load().catch((cause) => setError(staffErrorMessage(cause, t('manageStaff.scheduleForm.absenceLoadError'), t)));
    }, [load, t]);

    /** Other dates: the bookings of the refused ones are no longer the question. */
    const changed = () => { setReview(false); setConflicts(NO_SCHEDULE_CONFLICTS); setError(''); };

    /** `closeWithBookings`: «Закрыть и решить позже», after the refusal has shown the bookings. */
    const create = async (closeWithBookings = false) => {
        if (inFlight.current) return;
        setConflicts(NO_SCHEDULE_CONFLICTS);
        if (!validTimeOff(from, to, today)) { setError(t('manageStaff.scheduleForm.absenceInvalid')); return; }
        if (!review) { setError(''); setNotice(''); setReview(true); return; }
        inFlight.current = true; setBusy(true); setError('');
        try {
            const left = await closeDays({ from, to, reason }, closeWithBookings);
            setReview(false); setReason('');
            setNotice(left ? t('manageStaff.scheduleForm.closedLater', { count: left }) : t('manageStaff.scheduleForm.absenceCreated'));
            await Promise.all([load(), onChanged()]);
        } catch (cause) {
            setConflicts(scheduleConflictsOf(cause));
            setError(staffErrorMessage(cause, t('manageStaff.scheduleForm.absenceSaveError'), t));
        } finally { inFlight.current = false; setBusy(false); }
    };

    const cancel = async (item: TimeOff) => {
        if (inFlight.current) return;
        const accepted = await confirm({
            title: t('manageStaff.scheduleForm.absenceCancel'),
            message: `${t('manageStaff.scheduleForm.absenceCancelReview')} ${dmy(item.date_from)} — ${dmy(item.date_to)}`,
            confirmLabel: t('manageStaff.scheduleForm.absenceCancelConfirm'),
            cancelLabel: t('manageStaff.scheduleForm.absenceBack'),
            variant: 'danger',
        });
        if (!accepted) return;
        inFlight.current = true; setBusy(true); setError(''); setConflicts(NO_SCHEDULE_CONFLICTS);
        try {
            await cancelTimeOff(bizId, staffId, item.id);
            setNotice(t('manageStaff.scheduleForm.absenceCancelled'));
            refreshBookingsToDecide(queryClient);
            await Promise.all([load(), onChanged()]);
        } catch (cause) {
            setError(staffErrorMessage(cause, t('manageStaff.scheduleForm.absenceSaveError'), t));
        } finally { inFlight.current = false; setBusy(false); }
    };

    /** «Выйти раньше»: the absence ends yesterday, the master works from today. */
    const endEarly = async (item: TimeOff) => {
        if (inFlight.current) return;
        const accepted = await confirm({
            title: t('manageStaff.scheduleForm.absenceEndEarly'),
            message: `${dmy(item.date_from)} — ${dmy(item.date_to)}. ${t('manageStaff.scheduleForm.absenceEndEarlyReview')}`,
            confirmLabel: t('manageStaff.scheduleForm.absenceEndEarlyConfirm'),
            cancelLabel: t('manageStaff.scheduleForm.absenceBack'),
        });
        if (!accepted) return;
        inFlight.current = true; setBusy(true); setError(''); setConflicts(NO_SCHEDULE_CONFLICTS);
        try {
            await endTimeOffEarly(bizId, staffId, item.id);
            setNotice(t('manageStaff.scheduleForm.absenceEndedEarly'));
            refreshBookingsToDecide(queryClient);
            await Promise.all([load(), onChanged()]);
        } catch (cause) {
            setConflicts(scheduleConflictsOf(cause));
            setError(staffErrorMessage(cause, t('manageStaff.scheduleForm.absenceSaveError'), t));
        } finally { inFlight.current = false; setBusy(false); }
    };

    return (
        <Section title={t('manageStaff.scheduleForm.absenceTitle')} caption={t('manageStaff.scheduleForm.absenceHint')}>
            <View style={ui.card}>
                {today ? (
                    <>
                        <DateStepper label={t('manageStaff.scheduleForm.absenceFrom')} value={from || today} min={today} today={today} disabled={busy}
                            onChange={(value) => { setFromDate(value); if (to < value) setTo(value); changed(); }} />
                        <DateStepper label={t('manageStaff.scheduleForm.absenceTo')} value={to || from || today} min={from || today} disabled={busy}
                            onChange={(value) => { setTo(value); changed(); }} />
                    </>
                ) : null}
                <FormField label={t('manageStaff.scheduleForm.absenceReason')} value={reason} maxLength={240} editable={!busy}
                    onChangeText={(value) => { setReason(value); setReview(false); }} containerStyle={styles.reason} />
                {review ? <FeedbackBanner variant="info" message={`${t('manageStaff.scheduleForm.absenceReview')} ${dmy(from)} — ${dmy(to)}. ${t('manageStaff.scheduleForm.conflictHint')}${to > from ? ` ${t('manageStaff.scheduleForm.absenceStartedHint')}` : ''}`} compact /> : null}
                <View style={styles.formActions}>
                    {review ? <Button title={t('manageStaff.scheduleForm.absenceBack')} onPress={() => setReview(false)} disabled={busy} variant="ghost" style={styles.secondary} /> : null}
                    <Button
                        title={t(review ? 'manageStaff.scheduleForm.absenceConfirm' : 'manageStaff.scheduleForm.absenceReviewButton')}
                        onPress={() => void create()}
                        disabled={busy || !today}
                        loading={busy}
                        variant="secondary"
                        style={styles.primary}
                    />
                </View>
            </View>
            {error ? (
                <FeedbackBanner variant="danger" message={conflicts.total && review ? t('manageStaff.scheduleForm.closeLaterTitle') : error} compact
                    action={conflicts.total ? undefined : <Button title={t('manageStaff.scheduleForm.retry')} size="sm" variant="outline" onPress={() => void load().then(() => setError('')).catch(() => {})} />} />
            ) : null}
            <ScheduleConflictList bizId={bizId} conflicts={conflicts} timezone={timezone} busy={busy} onCloseLater={review ? () => void create(true) : undefined} />
            {notice ? <FeedbackBanner variant="success" message={notice} compact /> : null}
            <Text style={ui.label}>{t('manageStaff.scheduleForm.absenceHistory')}</Text>
            {items.length === 0 ? (
                <Text style={ui.muted}>{t('manageStaff.scheduleForm.absenceEmpty')}</Text>
            ) : (
                <View style={styles.list}>
                    {items.map((item, index) => (
                        <View key={item.id}>
                            {index > 0 ? <View style={ui.hairline} /> : null}
                            <View style={styles.absence}>
                                <View style={styles.absenceBody}>
                                    <Text style={ui.strong}>{dmy(item.date_from)} — {dmy(item.date_to)}</Text>
                                    {item.reason ? <Text style={ui.muted}>{item.reason}</Text> : null}
                                </View>
                                <Badge
                                    label={t(item.cancelled_at ? 'manageStaff.scheduleForm.absenceCancelledState'
                                        : item.ended_early ? 'manageStaff.scheduleForm.absenceEndedEarlyState' : 'manageStaff.scheduleForm.absenceActive')}
                                    tone={item.cancelled_at || item.ended_early ? 'muted' : 'warning'}
                                />
                            </View>
                            {!item.cancelled_at && item.date_from >= today ? (
                                <Button
                                    title={t('manageStaff.scheduleForm.absenceCancel')}
                                    onPress={() => void cancel(item)}
                                    disabled={busy}
                                    variant="ghost"
                                    size="sm"
                                    textStyle={styles.dangerText}
                                    style={styles.absenceCancel}
                                />
                            ) : null}
                            {canEndTimeOffEarly(item, today) ? (
                                <Button
                                    title={t('manageStaff.scheduleForm.absenceEndEarly')}
                                    onPress={() => void endEarly(item)}
                                    disabled={busy}
                                    variant="ghost"
                                    size="sm"
                                    style={styles.absenceCancel}
                                    testID="absence-end-early"
                                />
                            ) : null}
                        </View>
                    ))}
                </View>
            )}
        </Section>
    );
}

const styles = StyleSheet.create({
    root: { gap: layout.sectionGap },
    pager: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    pagerButton: {
        width: MIN_TOUCH_TARGET,
        height: MIN_TOUCH_TARGET,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: radii.md,
        backgroundColor: colors.fill.input,
    },
    pagerLabel: { ...typeScale.bodyStrong, color: colors.text.primary, flex: 1, textAlign: 'center' },
    pagerToday: {
        minHeight: MIN_TOUCH_TARGET,
        justifyContent: 'center',
        paddingHorizontal: space.md,
        borderRadius: radii.md,
        backgroundColor: colors.tone.accent.bg,
    },
    pagerTodayText: { ...typeScale.callout, fontWeight: '600', color: colors.tone.accent.fg },
    list: { backgroundColor: colors.surface.card, borderRadius: radii.lg, paddingHorizontal: space.lg },
    snapshotRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingVertical: space.md },
    snapshotDate: { width: 92, gap: space.xxs },
    snapshotBody: { flex: 1, gap: space.xxs },
    tools: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
    dayHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
    dayTitle: { ...typeScale.headline, color: colors.text.primary },
    ranges: { gap: space.sm },
    remove: {
        width: MIN_TOUCH_TARGET,
        height: MIN_TOUCH_TARGET,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: radii.md,
        backgroundColor: colors.tone.danger.bg,
    },
    add: { alignSelf: 'flex-start', paddingHorizontal: space.sm },
    addText: { color: colors.tone.accent.fg },
    reason: { marginBottom: 0 },
    formActions: { flexDirection: 'row', gap: space.md },
    secondary: { flex: 1 },
    primary: { flex: 2 },
    planned: { gap: space.xs, paddingVertical: space.md },
    lengthRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    lengthLabel: { flex: 1 },
    lengthValue: { ...typeScale.headline, color: colors.text.primary, minWidth: 32, textAlign: 'center' },
    preview: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
    previewCell: {
        width: 40,
        height: 40,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: radii.md,
        borderWidth: 1,
        borderColor: colors.border.subtle,
    },
    previewWork: { backgroundColor: colors.tone.accent.bg, borderColor: colors.tone.accent.fg },
    previewText: { ...typeScale.callout, color: colors.text.muted },
    previewWorkText: { color: colors.tone.accent.fg, fontWeight: '600' },
    plannedAction: { alignSelf: 'flex-start', marginTop: space.xs },
    absence: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingTop: space.md, paddingBottom: space.sm },
    absenceBody: { flex: 1, gap: space.xxs },
    absenceCancel: { alignSelf: 'flex-start', paddingHorizontal: 0, marginBottom: space.xs },
    dangerText: { color: colors.tone.danger.fg },
});
