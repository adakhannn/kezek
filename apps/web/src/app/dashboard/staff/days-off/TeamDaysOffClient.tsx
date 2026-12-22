'use client';

import type {
    DayOffClaimResult,
    DayOffLogItem,
    DayOffMode,
    DayOffOccupant,
    DayOffSettings,
    DayOffTeamBoard,
    DayOffTeamGroup,
    DayOffTeamStaff,
} from '@shared-client/dayOff';
import { useCallback, useEffect, useRef, useState } from 'react';

import { ConflictsSection, GroupBoard, LogSection, SettingsSection, StaffSection } from './TeamDaysOffSections';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { Skeleton } from '@/components/ui/Skeleton';
import {
    dayLabel,
    dayMonthLabel,
    dayOffFetch,
    fillDayOffText as fill,
    jsonInit,
    joinNames,
    manageDayOffErrorText,
    shiftWeek,
    type DayOffApiResult,
    type DayOffLocale,
    type DayOffT,
    weekDays,
} from '@/lib/dayOff/dayOffView';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

const BOARD = '/api/dashboard/days-off';

type WeekChoice = 'prev' | 'current' | 'next';
type AssignState = { group: DayOffTeamGroup; date: string; staffId: string; error: string };
type ForceState = { staffId: string; date: string; title: string; message: string };
type RemoveState = { claimId: string; name: string; date: string };

function readBoard(week: string | null) {
    return dayOffFetch<DayOffTeamBoard>(week ? `${BOARD}?weekStart=${week}` : BOARD);
}

/**
 * «Выходные команды» (/dashboard/staff/days-off, day-off SPEC v3 §4.6, CONTRACT §4): settings (feature
 * switch, default mode and limit), per-master mode and limit with «Заполнить по часам филиала», the board of
 * each branch group for W−1 … W+1 (opens on W+1) with assign (force after an explicit confirmation), remove,
 * the conflicts block (remove / keep over the rule) and the log.
 */
export default function TeamDaysOffClient() {
    const { t: translate, locale } = useLanguage();
    const t = translate as DayOffT;
    const lang = locale as DayOffLocale;
    const bizId = useDashboardBizId();
    const [board, setBoard] = useState<DayOffTeamBoard | null>(null);
    const [weekStart, setWeekStart] = useState<string | null>(null);
    const [unavailable, setUnavailable] = useState(false);
    const [loadError, setLoadError] = useState('');
    const [log, setLog] = useState<{ items: DayOffLogItem[]; nextBefore: number | null }>({ items: [], nextBefore: null });
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const [error, setError] = useState('');
    const [assign, setAssign] = useState<AssignState | null>(null);
    const [force, setForce] = useState<ForceState | null>(null);
    const [remove, setRemove] = useState<RemoveState | null>(null);
    const [fillFor, setFillFor] = useState<DayOffTeamStaff[] | null>(null);
    const [allToPick, setAllToPick] = useState(false);
    const inFlight = useRef(false);

    const loadLog = useCallback(async (week: string, before: number | null) => {
        const query = new URLSearchParams({ weekStart: week });
        if (before) query.set('before', String(before));
        const result = await dayOffFetch<{ items: DayOffLogItem[]; nextBefore: number | null }>(`${BOARD}/log?${query}`);
        if (!result.ok) return;
        setLog((current) => ({ items: before ? [...current.items, ...result.data.items] : result.data.items, nextBefore: result.data.nextBefore }));
    }, []);

    const apply = useCallback((result: DayOffApiResult<DayOffTeamBoard>): DayOffTeamBoard | null => {
        if (result.ok) {
            setBoard(result.data);
            setLoadError('');
            void loadLog(result.data.weekStart, null);
            return result.data;
        }
        if (result.status === 503 && result.error === 'service_unavailable') setUnavailable(true);
        else if (result.status === 403 && result.error === 'forbidden') setLoadError(t('manageDaysOff.forbidden'));
        else setLoadError(result.message || t('manageDaysOff.loadError'));
        return null;
    }, [loadLog, t]);

    const load = useCallback(async (week: string | null) => apply(await readBoard(week)), [apply]);

    useEffect(() => {
        let active = true;
        void readBoard(weekStart).then((result) => { if (active) apply(result); });
        return () => { active = false; };
    }, [apply, weekStart]);

    /** Runs one write; a refusal shows its localized message and the board is read again either way. */
    async function run<T>(request: () => Promise<DayOffApiResult<T>>, success: string, onRefusal?: (result: Extract<DayOffApiResult<T>, { ok: false }>) => boolean) {
        if (inFlight.current) return null;
        inFlight.current = true;
        setBusy(true);
        setError('');
        setNotice('');
        const result = await request();
        if (result.ok) setNotice(success);
        else if (!onRefusal?.(result)) setError(manageDayOffErrorText(result, t, lang, board?.window.timeZone ?? 'Asia/Bishkek'));
        const fresh = await load(weekStart);
        inFlight.current = false;
        setBusy(false);
        return result.ok ? { result, fresh } : null;
    }

    if (unavailable) {
        return <EmptyState title={t('manageDaysOff.unavailableTitle')} description={t('manageDaysOff.unavailableMessage')} />;
    }

    if (!board) {
        return loadError ? (
            <AlertBanner variant="danger" message={loadError}
                action={<Button type="button" size="sm" variant="secondary" onClick={() => void load(weekStart)}>{t('manageDaysOff.retry')}</Button>} />
        ) : (
            <div className="space-y-3" aria-busy="true">
                <Skeleton className="h-40 w-full" />
                <Skeleton className="h-64 w-full" />
            </div>
        );
    }

    const current = board.window.currentWeekStart;
    const today = board.window.today;
    const choice: WeekChoice = board.weekStart < current ? 'prev' : board.weekStart > current ? 'next' : 'current';
    const pastWeek = choice === 'prev';
    const canEdit = (date: string) => !pastWeek && date >= today;
    const names = new Map(board.staff.map((member) => [member.staffId, member.name]));

    function saveSettings(patch: Partial<Pick<DayOffSettings, 'enabled' | 'defaultMode' | 'defaultQuota'>>) {
        void run(() => dayOffFetch<DayOffSettings>(`${BOARD}/settings`, jsonInit('PUT', patch, bizHeaders(bizId))), t('manageDaysOff.saved'));
    }

    async function saveProfile(staff: DayOffTeamStaff[], patch: { mode?: DayOffMode | null; quotaPerWeek?: number | null }, success = t('manageDaysOff.saved')) {
        const done = await run(
            () => dayOffFetch<{ updated: number }>(`${BOARD}/profile`, jsonInit('PUT', { staffIds: staff.map((member) => member.staffId), ...patch })),
            success,
        );
        // A master switched to «Выбирает сам» should get working hours on every open day (SPEC §2.2).
        if (done?.fresh && patch.mode !== undefined) {
            const switched = new Set(staff.map((member) => member.staffId));
            const left = done.fresh.staff.filter((member) => switched.has(member.staffId) && member.mode === 'pick' && member.hasFixedDaysOff);
            if (left.length) setFillFor(left);
        }
    }

    function assignDay(staffId: string, date: string, withForce: boolean) {
        void run(
            () => dayOffFetch<DayOffClaimResult>(BOARD, jsonInit('POST', withForce ? { staffId, date, force: true } : { staffId, date })),
            fill(t('manageDaysOff.assigned'), { name: names.get(staffId) ?? '', date: dayLabel(date, lang) }),
            (refusal) => {
                if (withForce) return false;
                if (refusal.error === 'day_off_taken') {
                    const occupants = (refusal.details?.occupants ?? []) as DayOffOccupant[];
                    setForce({ staffId, date, title: t('manageDaysOff.assignOverRuleTitle'), message: fill(t('manageDaysOff.assignOverRuleBody'), { names: joinNames(occupants.map((o) => o.name), t) }) });
                    return true;
                }
                if (refusal.error === 'day_off_quota') {
                    const details = refusal.details as { used?: number; quota?: number } | undefined;
                    setForce({ staffId, date, title: t('manageDaysOff.assignOverQuotaTitle'), message: fill(t('manageDaysOff.assignOverQuotaBody'), { used: details?.used ?? 0, quota: details?.quota ?? 0 }) });
                    return true;
                }
                return false;
            },
        );
    }

    const weeks: { value: WeekChoice; label: string; start: string }[] = [
        { value: 'prev', label: t('manageDaysOff.week.prev'), start: shiftWeek(current, -1) },
        { value: 'current', label: t('manageDaysOff.week.current'), start: current },
        { value: 'next', label: t('manageDaysOff.week.next'), start: board.window.nextWeekStart },
    ];

    return (
        // Switched off: the settings come first so the owner can turn it on; on: the board comes first.
        <div className="flex flex-col gap-6">
            <div className={board.enabled ? 'order-1' : undefined}>
                <SettingsSection settings={board.settings} busy={busy} t={t} onChange={saveSettings} />
            </div>

            {(notice || error) && (
                <div aria-live="polite">
                    {notice && <p role="status" className="text-sm font-semibold text-[var(--status-success)]">{notice}</p>}
                    {error && <AlertBanner variant="warning" message={error} />}
                </div>
            )}

            <div className={board.enabled ? 'order-1' : undefined}>
            <StaffSection board={board} busy={busy} t={t}
                onMode={(member, mode) => void saveProfile([member], { mode })}
                onQuota={(member, quota) => void saveProfile([member], { quotaPerWeek: quota })}
                onAllToPick={() => setAllToPick(true)} />
            </div>

            <div className="space-y-3">
                <SegmentedControl<WeekChoice>
                    ariaLabel={t('manageDaysOff.title')}
                    value={choice}
                    fullWidth
                    disabled={busy}
                    onChange={(value) => setWeekStart(weeks.find((week) => week.value === value)?.start ?? null)}
                    options={weeks.map((week) => ({ value: week.value, label: week.label }))}
                />
                <p className="text-sm font-semibold text-[var(--text-primary)]" data-testid="days-off-week">
                    {fill(t('manageDaysOff.weekRange'), { from: dayMonthLabel(board.weekStart, lang), to: dayMonthLabel(weekDays(board.weekStart)[6], lang) })}
                </p>
                {pastWeek && <p className="text-sm text-[var(--text-muted)]">{t('manageDaysOff.pastWeek')}</p>}
                {choice === 'current' && <p className="text-sm text-[var(--text-muted)]">{t('manageDaysOff.frozenWeek')}</p>}
                {choice === 'next' && <p className="text-sm text-[var(--text-muted)]">{t('manageDaysOff.publishHint')}</p>}
            </div>

            <ConflictsSection board={board} busy={busy} t={t} locale={lang} canEdit={canEdit}
                onRemove={(occupant, date) => occupant.claimId && setRemove({ claimId: occupant.claimId, name: occupant.name, date })}
                onKeep={(occupant) => occupant.claimId && void run(
                    () => dayOffFetch<{ claimId: string }>(`${BOARD}/${occupant.claimId}/keep`, jsonInit('POST', {})),
                    t('manageDaysOff.kept'),
                )} />

            {board.groups.map((group) => (
                <GroupBoard key={group.key} group={group} board={board} busy={busy} t={t} locale={lang} canEdit={canEdit}
                    onAssign={(target, date) => setAssign({ group: target, date, staffId: target.staffIds[0] ?? '', error: '' })}
                    onRemove={(occupant, date) => occupant.claimId && setRemove({ claimId: occupant.claimId, name: occupant.name, date })} />
            ))}

            <div className="order-2">
            <LogSection items={log.items} hasMore={log.nextBefore !== null} busy={busy} t={t} locale={lang} timeZone={board.window.timeZone}
                onMore={() => void loadLog(board.weekStart, log.nextBefore)} />
            </div>

            <Dialog
                open={assign !== null}
                onClose={() => { if (!busy) setAssign(null); }}
                title={assign ? fill(t('manageDaysOff.assignTitle'), { date: dayLabel(assign.date, lang) }) : ''}
                size="sm"
                footer={
                    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                        <Button type="button" variant="secondary" disabled={busy} onClick={() => setAssign(null)}>{t('manageDaysOff.cancel')}</Button>
                        <Button type="button" disabled={busy || !assign?.staffId} isLoading={busy} data-testid="days-off-assign-submit"
                            onClick={() => { if (assign) { const target = assign; setAssign(null); assignDay(target.staffId, target.date, false); } }}>
                            {t('manageDaysOff.assignSubmit')}
                        </Button>
                    </div>
                }
            >
                {assign && (
                    <label className="block space-y-2">
                        <span className="text-sm font-medium text-[var(--text-secondary)]">{t('manageDaysOff.assignStaff')}</span>
                        <select className="min-h-11 w-full rounded-[var(--radius-control)] border border-[var(--border-default)] bg-[var(--surface-card)] px-3 text-sm text-[var(--text-primary)]"
                            value={assign.staffId} onChange={(event) => setAssign({ ...assign, staffId: event.target.value })} data-testid="days-off-assign-staff">
                            {assign.group.staffIds.map((id) => <option key={id} value={id}>{names.get(id) ?? id}</option>)}
                        </select>
                    </label>
                )}
            </Dialog>

            <ConfirmDialog
                open={force !== null}
                onClose={() => setForce(null)}
                onConfirm={() => { if (force) { const target = force; setForce(null); assignDay(target.staffId, target.date, true); } }}
                title={force?.title ?? ''}
                message={force?.message ?? ''}
                confirmLabel={t('manageDaysOff.assignAnyway')}
                cancelLabel={t('manageDaysOff.cancel')}
                isLoading={busy}
            />

            <ConfirmDialog
                open={remove !== null}
                onClose={() => setRemove(null)}
                onConfirm={() => {
                    if (!remove) return;
                    const target = remove;
                    setRemove(null);
                    void run(() => dayOffFetch<{ claimId: string }>(`${BOARD}/${target.claimId}/cancel`, jsonInit('POST', {})), t('manageDaysOff.removed'));
                }}
                title={t('manageDaysOff.removeTitle')}
                message={remove ? fill(t('manageDaysOff.removeBody'), { name: remove.name, date: dayLabel(remove.date, lang) }) : ''}
                confirmLabel={t('manageDaysOff.remove')}
                cancelLabel={t('manageDaysOff.cancel')}
                confirmVariant="danger"
                isLoading={busy}
            />

            <ConfirmDialog
                open={allToPick}
                onClose={() => setAllToPick(false)}
                onConfirm={() => {
                    setAllToPick(false);
                    void saveProfile(board.staff, { mode: 'pick' }, fill(t('manageDaysOff.updatedCount'), { count: board.staff.length }));
                }}
                title={t('manageDaysOff.allToPick')}
                message={t('manageDaysOff.allToPickBody')}
                confirmLabel={t('manageDaysOff.mode.pick')}
                cancelLabel={t('manageDaysOff.cancel')}
                isLoading={busy}
            />

            <Dialog
                open={fillFor !== null}
                onClose={() => setFillFor(null)}
                title={t('manageDaysOff.fillByBranchHours')}
                size="sm"
                footer={<Button type="button" variant="secondary" onClick={() => setFillFor(null)}>{t('manageDaysOff.later')}</Button>}
            >
                <p className="text-sm text-[var(--text-secondary)]">{fill(t('manageDaysOff.fillPromptBody'), { action: t('staff.schedule.applyBranch') })}</p>
                <ul className="mt-3 space-y-2">
                    {(fillFor ?? []).map((member) => (
                        <li key={member.staffId}>
                            <Link className="font-semibold text-[var(--accent-text)] underline" href={`/dashboard/staff/${member.staffId}/schedule`}>
                                {member.name}: {t('manageDaysOff.openSchedule')}
                            </Link>
                        </li>
                    ))}
                </ul>
            </Dialog>
        </div>
    );
}
