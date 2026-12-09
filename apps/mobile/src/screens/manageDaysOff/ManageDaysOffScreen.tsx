import { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { DayOffOccupant, DayOffTeamBoard, DayOffTeamStaff } from '@shared-client/dayOff';

import SegmentedTabs from '../../components/SegmentedTabs';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import Screen from '../../components/ui/Screen';
import ScreenIntro from '../../components/ui/ScreenIntro';
import { SkeletonList } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { typeScale } from '../../constants/theme';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage, type Translate } from '../../i18n';
import {
    dayOffDayLabel,
    dayOffErrorText,
    dayOffFailure,
    dayOffHiddenReason,
    dayOffWeekRange,
    joinNames,
    refusalBookingLine,
    refusalBookings,
    refusalOccupants,
    retryDayOffRead,
    type DayOffFailure,
} from '../../lib/dayOff';
import { errorHaptic, successHaptic } from '../../lib/haptics';
import { subscribeToDayOffPushes } from '../../lib/pushNotifications';
import type { RootStackParamList } from '../../navigation/types';
import {
    assignDayOff,
    fetchTeamBoard,
    keepDayOffOverRule,
    manageDaysOffKeys,
    releaseDayOff,
    updateDayOffProfile,
    updateDayOffSettings,
    type ProfilePatch,
    type SettingsPatch,
} from './api';
import { ConflictsSection, GroupCalendar, SettingsSection, StaffSection } from './ManageDaysOffSections';
import { DaySheet, ProfileSheet } from './ManageDaysOffSheets';
import { weekStartOf, type WeekKey } from './manageDaysOffModel';

type Navigation = NativeStackNavigationProp<RootStackParamList, 'ManageDaysOff'>;

/** The manager's text for a refused write; bookings are listed, the rest shares the master's texts. */
export function manageDayOffErrorText(failure: DayOffFailure, t: Translate, timeZone: string | null | undefined): string {
    if (failure.code === 'forbidden') return t('manageDaysOff.forbidden');
    if (failure.code === 'day_off_not_working_day') return t('manageDaysOff.notWorkingDay');
    if (failure.code === 'day_off_has_bookings') {
        const list = refusalBookings(failure.details).slice(0, 3).map((booking) => refusalBookingLine(booking, timeZone)).join('; ');
        return t('manageDaysOff.hasBookings', { list });
    }
    return dayOffErrorText(failure, t, timeZone);
}

/**
 * «Выходные команды» (day-off SPEC v3 §4.6, the website's /dashboard/staff/days-off): the calendar of every
 * group of branches for W−1..W+1 (opening on next week) with «Филиалы 1 и 2 — общий выходной (через
 * Айбек)», conflicts with «Снять» / «Оставить сверх правила», assigning with an explicit over-the-rule
 * confirmation, the mode and quota of every master, the settings and the log. The board is readable while
 * the business has the feature off (so the owner can turn it on); a server without it answers 503.
 */
export default function ManageDaysOffScreen() {
    const navigation = useNavigation<Navigation>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageDaysOff'>>();
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const bizId = params.bizId;
    const [weekKey, setWeekKey] = useState<WeekKey>('next');
    const [openDay, setOpenDay] = useState<{ groupKey: string; date: string } | null>(null);
    const [profile, setProfile] = useState<DayOffTeamStaff | null>(null);
    const [busy, setBusy] = useState(false);
    const [refreshing, setRefreshing] = useState(false);

    const nextBoard = useQuery({
        queryKey: manageDaysOffKeys.board(bizId, null),
        queryFn: () => fetchTeamBoard(bizId, null),
        retry: retryDayOffRead,
    });
    const weekStart = weekKey !== 'next' && nextBoard.data ? weekStartOf(weekKey, nextBoard.data.window) : null;
    const otherBoard = useQuery({
        queryKey: manageDaysOffKeys.board(bizId, weekStart),
        queryFn: () => fetchTeamBoard(bizId, weekStart),
        enabled: !!weekStart,
        retry: retryDayOffRead,
    });
    const shown = weekKey === 'next' ? nextBoard : otherBoard;

    useEffect(() => subscribeToDayOffPushes(() => {
        void queryClient.invalidateQueries({ queryKey: manageDaysOffKeys.business(bizId) });
    }), [bizId, queryClient]);

    const invalidate = () => queryClient.invalidateQueries({ queryKey: manageDaysOffKeys.business(bizId) });

    const refresh = async () => {
        setRefreshing(true);
        try {
            await invalidate();
        } finally {
            setRefreshing(false);
        }
    };

    if (nextBoard.isLoading) {
        return (
            <Screen testID="manage-days-off-loading">
                <SkeletonList rows={7} avatar={false} />
            </Screen>
        );
    }

    if (nextBoard.error && !nextBoard.data) {
        const hidden = dayOffHiddenReason(nextBoard.error);
        const forbidden = dayOffFailure(nextBoard.error).status === 403 && !hidden;
        if (hidden || forbidden) {
            return (
                <Screen refreshing={refreshing} onRefresh={refresh} testID={forbidden ? 'manage-days-off-forbidden' : 'manage-days-off-unavailable'}>
                    <EmptyState
                        icon={forbidden ? 'lock-closed-outline' : 'calendar-outline'}
                        title={t(forbidden ? 'manageDaysOff.forbidden' : 'manageDaysOff.unavailableTitle')}
                        message={forbidden ? undefined : t('manageDaysOff.unavailableMessage')}
                    />
                </Screen>
            );
        }
        return (
            <Screen refreshing={refreshing} onRefresh={refresh}>
                <ErrorState title={t('manageDaysOff.loadError')} onRetry={() => void nextBoard.refetch()} />
            </Screen>
        );
    }

    const base = nextBoard.data as DayOffTeamBoard;
    const tz = base.window.timeZone;
    const settings = base.settings;
    const routeParams = { bizId, bizName: params.bizName, tz: params.tz ?? tz };

    const failWith = async (error: unknown, fallback?: (failure: DayOffFailure) => Promise<boolean>) => {
        const failure = dayOffFailure(error);
        if (fallback && await fallback(failure)) return;
        errorHaptic();
        showToast(manageDayOffErrorText(failure, t, tz), 'error');
        await invalidate();
    };

    const run = async (action: () => Promise<unknown>, success: string, fallback?: (failure: DayOffFailure) => Promise<boolean>) => {
        setBusy(true);
        try {
            await action();
            successHaptic();
            showToast(success, 'success');
            await invalidate();
            return true;
        } catch (error) {
            await failWith(error, fallback);
            return false;
        } finally {
            setBusy(false);
        }
    };

    const changeSettings = (patch: SettingsPatch) => {
        void run(() => updateDayOffSettings(bizId, patch), t('manageDaysOff.saved'));
    };

    const assign = async (member: DayOffTeamStaff, date: string, force = false): Promise<void> => {
        const label = dayOffDayLabel(date, t);
        // A refusal that only the rule causes is shown first; «force» goes only after an explicit yes (§11 #7).
        const overRule = async (failure: DayOffFailure) => {
            if (force || (failure.code !== 'day_off_taken' && failure.code !== 'day_off_quota')) return false;
            const taken = failure.code === 'day_off_taken';
            const names = joinNames(refusalOccupants(failure.details).map((occupant) => occupant.name), t('manageDaysOff.and'));
            const used = Number(failure.details.used ?? member.used);
            const quota = Number(failure.details.quota ?? member.quotaPerWeek);
            const accepted = await confirm({
                title: t(taken ? 'manageDaysOff.assignOverRuleTitle' : 'manageDaysOff.assignOverQuotaTitle'),
                message: taken ? t('manageDaysOff.assignOverRuleBody', { names }) : t('manageDaysOff.assignOverQuotaBody', { used, quota }),
                confirmLabel: t('manageDaysOff.assignAnyway'),
                cancelLabel: t('cabinet.ui.cancel'),
            });
            if (accepted) await assign(member, date, true);
            return true;
        };
        const done = await run(() => assignDayOff(bizId, member.staffId, date, force), t('manageDaysOff.assigned', { name: member.name, date: label }), overRule);
        if (done) setOpenDay(null);
    };

    const remove = async (occupant: DayOffOccupant, date: string) => {
        if (!occupant.claimId) return;
        const accepted = await confirm({
            title: t('manageDaysOff.removeTitle'),
            message: t('manageDaysOff.removeBody', { name: occupant.name, date: dayOffDayLabel(date, t) }),
            confirmLabel: t('manageDaysOff.remove'),
            cancelLabel: t('cabinet.ui.cancel'),
            variant: 'danger',
        });
        if (!accepted) return;
        const claimId = occupant.claimId;
        if (await run(() => releaseDayOff(bizId, claimId), t('manageDaysOff.removed'))) setOpenDay(null);
    };

    const keep = async (occupant: DayOffOccupant) => {
        if (!occupant.claimId) return;
        const claimId = occupant.claimId;
        if (await run(() => keepDayOffOverRule(bizId, claimId), t('manageDaysOff.kept'))) setOpenDay(null);
    };

    const openSchedule = (member: DayOffTeamStaff) => navigation.navigate('ManageStaffSchedule', {
        ...routeParams, staffId: member.staffId, staffName: member.name,
    });

    // Switching a master to «Выбирает сам» offers the existing «Применить часы филиала» (SPEC §2.2).
    const offerFill = async (member: DayOffTeamStaff) => {
        const accepted = await confirm({
            title: t('manageDaysOff.fillByBranchHours'),
            message: t('manageDaysOff.fillPromptBody', { action: t('manageStaff.staff.schedule.applyBranch') }),
            confirmLabel: t('manageDaysOff.openSchedule'),
            cancelLabel: t('manageDaysOff.later'),
        });
        if (accepted) openSchedule(member);
    };

    const saveProfile = async (member: DayOffTeamStaff, patch: ProfilePatch) => {
        const done = await run(() => updateDayOffProfile(bizId, [member.staffId], patch), t('manageDaysOff.saved'));
        if (!done) return;
        setProfile(null);
        const nextMode = patch.mode === undefined ? member.mode : patch.mode ?? settings.defaultMode;
        if (nextMode === 'pick' && member.mode !== 'pick') await offerFill(member);
    };

    const allToPick = async () => {
        const accepted = await confirm({
            title: t('manageDaysOff.allToPick'),
            message: t('manageDaysOff.allToPickBody'),
            confirmLabel: t('manageDaysOff.mode.pick'),
            cancelLabel: t('cabinet.ui.cancel'),
        });
        if (!accepted) return;
        // The server answers the number of masters in the list (CONTRACT §11 #24), the same count.
        const ids = base.staff.map((member) => member.staffId);
        await run(() => updateDayOffProfile(bizId, ids, { mode: 'pick' }), t('manageDaysOff.updatedCount', { count: ids.length }));
    };

    const intro = params.bizName ? <ScreenIntro>{params.bizName}</ScreenIntro> : null;

    if (!base.enabled) {
        return (
            <Screen refreshing={refreshing} onRefresh={refresh} testID="manage-days-off-disabled">
                {intro}
                <FeedbackBanner variant="info" message={t('manageDaysOff.disabledNote')} />
                <SettingsSection settings={settings} busy={busy} onChange={changeSettings} />
            </Screen>
        );
    }

    const board = shown.data;
    const weekTabs = [
        { key: 'prev' as const, label: t('manageDaysOff.week.prev') },
        { key: 'current' as const, label: t('manageDaysOff.week.current') },
        { key: 'next' as const, label: t('manageDaysOff.week.next') },
    ];
    const openGroup = board && openDay ? board.groups.find((group) => group.key === openDay.groupKey) ?? null : null;

    return (
        <Screen refreshing={refreshing} onRefresh={refresh} testID="manage-days-off-screen">
            {intro}
            <SegmentedTabs tabs={weekTabs} value={weekKey} onChange={setWeekKey} testID="days-off-weeks" />
            <Text style={styles.range}>{dayOffWeekRange(weekStart ?? base.weekStart, t)}</Text>

            {!board ? (
                shown.error ? (
                    <ErrorState title={t('manageDaysOff.loadError')} onRetry={() => void shown.refetch()} compact />
                ) : (
                    <SkeletonList rows={7} avatar={false} testID="manage-days-off-week-loading" />
                )
            ) : (
                <>
                    {board.frozen ? <FeedbackBanner variant="info" message={t('manageDaysOff.frozenWeek')} compact /> : null}
                    {weekKey === 'next' && !board.frozen ? <FeedbackBanner variant="info" message={t('manageDaysOff.publishHint')} compact /> : null}
                    {board.staff.length <= 1 ? <Text style={styles.hint}>{t('manageDaysOff.singleMasterHint')}</Text> : null}

                    <ConflictsSection conflicts={board.conflicts} busy={busy} onRemove={(occupant, date) => void remove(occupant, date)} onKeep={(occupant) => void keep(occupant)} />

                    {board.groups.map((group) => (
                        <GroupCalendar key={group.key} group={group} onOpenDay={(date) => setOpenDay({ groupKey: group.key, date })} />
                    ))}
                </>
            )}

            <StaffSection
                staff={base.staff}
                settings={settings}
                busy={busy}
                onOpen={setProfile}
                onAllToPick={() => void allToPick()}
                onFill={openSchedule}
            />

            <SettingsSection settings={settings} busy={busy} onChange={changeSettings} />

            <ListGroup>
                <ListRow
                    icon="list-outline"
                    title={t('manageDaysOff.log')}
                    onPress={() => navigation.navigate('ManageDaysOffLog', { ...routeParams, weekStart: board?.weekStart ?? base.weekStart })}
                    testID="days-off-log-link"
                />
            </ListGroup>

            <DaySheet
                group={openGroup}
                date={openDay?.date ?? null}
                staff={board?.staff ?? base.staff}
                settings={settings}
                past={!!openDay && openDay.date < base.window.today}
                busy={busy}
                onClose={() => setOpenDay(null)}
                onAssign={(member, date) => void assign(member, date)}
                onRemove={(occupant, date) => void remove(occupant, date)}
                onKeep={(occupant) => void keep(occupant)}
            />
            <ProfileSheet
                member={profile}
                settings={settings}
                busy={busy}
                onClose={() => setProfile(null)}
                onSave={(member, patch) => void saveProfile(member, patch)}
            />
        </Screen>
    );
}

const styles = StyleSheet.create({
    range: { ...typeScale.callout, color: colors.text.secondary, fontVariant: ['tabular-nums'] },
    hint: { ...typeScale.callout, color: colors.text.secondary },
});
