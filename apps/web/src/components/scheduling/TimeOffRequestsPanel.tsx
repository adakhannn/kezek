'use client';

import { NO_SCHEDULE_CONFLICTS, type ScheduleConflicts } from '@shared-client/scheduleConflicts';
import type { TimeOffRequest, TimeOffRequestList } from '@shared-client/timeOffRequests';
import { useCallback, useEffect, useState } from 'react';

import { ConflictList } from './ScheduleConflicts';
import { ScheduleWriteError } from './scheduleApi';
import { decideTimeOff, fetchTimeOffRequests, OWNER_REQUESTS_ENDPOINT, requestRangeLabel } from './timeOffRequestsApi';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { refreshBookingsToDecide } from '@/components/dashboard/useBookingsToDecide';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';

type Problem = { id: string; message: string; conflicts: ScheduleConflicts; overRule: boolean; closeWithBookings: boolean };

/**
 * «Просьбы о выходном» in the team «График» (schedule step 9), under «Нужно решить»: a master's request with its dates and comment,
 * «Согласовать» and «Отклонить». An approval is the same absence as «Не работает» in the day card: bookings in the way are listed with
 * «Закрыть и решить позже», the day-off group rule asks «Назначить сверх правила». Nothing shows when no request waits, or when the
 * database does not have the feature yet (503).
 */
export function TimeOffRequestsPanel({ timezone, onChanged, notify }: {
    timezone?: string;
    /** The week of the team is read again after an approval. */
    onChanged: () => void;
    notify: (message: string) => void;
}) {
    const { t, locale } = useLanguage();
    const [list, setList] = useState<TimeOffRequestList | null>(null);
    const [loadError, setLoadError] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [declining, setDeclining] = useState<string | null>(null);
    const [note, setNote] = useState('');
    const [problem, setProblem] = useState<Problem | null>(null);

    const load = useCallback(async () => {
        try {
            setList(await fetchTimeOffRequests(OWNER_REQUESTS_ENDPOINT, undefined, t('timeOffRequests.loadError')));
            setLoadError('');
        } catch (cause) {
            setLoadError(cause instanceof Error ? cause.message : t('timeOffRequests.loadError'));
        }
    }, [t]);
    useEffect(() => { void load(); }, [load]);

    async function decide(request: TimeOffRequest, approve: boolean, options: { closeWithBookings?: boolean; confirmOverRule?: boolean } = {}) {
        setBusy(request.id);
        if (!options.closeWithBookings && !options.confirmOverRule) setProblem(null);
        const name = request.staffName ?? '';
        try {
            const left = await decideTimeOff(request.id, approve
                ? { decision: 'approve', closeWithBookings: options.closeWithBookings, confirmOverRule: options.confirmOverRule }
                : { decision: 'decline', note: note.trim() || null }, t('timeOffRequests.error'));
            setProblem(null); setDeclining(null); setNote('');
            if (approve) {
                refreshBookingsToDecide();
                onChanged();
            }
            notify(!approve ? t('timeOffRequests.declined').replace('{name}', name)
                : left ? t('timeOffRequests.approvedLater').replace('{name}', name).replace('{count}', String(left))
                    : t('timeOffRequests.approved').replace('{name}', name).replace('{range}', requestRangeLabel(request, locale, list?.today ?? request.from)));
        } catch (cause) {
            const refusal = cause instanceof ScheduleWriteError ? cause : null;
            setProblem({
                id: request.id,
                message: refusal?.message || t('timeOffRequests.error'),
                conflicts: refusal?.conflicts ?? NO_SCHEDULE_CONFLICTS,
                overRule: refusal?.code === 'day_off_occupied',
                closeWithBookings: options.closeWithBookings === true,
            });
        } finally {
            setBusy(null);
            await load();
        }
    }

    if (loadError) {
        return <AlertBanner variant="warning" compact message={loadError}
            action={<Button type="button" size="sm" variant="outline" onClick={() => void load()}>{t('timeOffRequests.retry')}</Button>} />;
    }
    if (!list || list.items.length === 0) return null;

    return <section aria-labelledby="time-off-requests-title" data-testid="time-off-requests"
        className="space-y-3 rounded-[var(--radius-card)] border border-[color:color-mix(in_srgb,var(--status-warning)_40%,transparent)] bg-[var(--status-warning-soft)] p-4">
        <div className="space-y-1">
            <h2 id="time-off-requests-title" className="type-section-title text-[var(--text-primary)]">{t('timeOffRequests.title')} ({list.items.length})</h2>
            <p className="text-sm text-[var(--text-secondary)]">{t('timeOffRequests.hint')}</p>
        </div>
        <ul className="space-y-2">
            {list.items.map((request) => {
                const working = busy === request.id;
                const mine = problem?.id === request.id ? problem : null;
                return <li key={request.id} data-testid="time-off-request"
                    className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3">
                    <div className="min-w-0">
                        <p className="font-semibold text-[var(--text-primary)]">{request.staffName}</p>
                        <p className="text-sm text-[var(--text-primary)]">{requestRangeLabel(request, locale, list.today)}</p>
                        {request.comment && <p className="break-words text-sm text-[var(--text-secondary)]">{request.comment}</p>}
                    </div>
                    {declining === request.id ? <div className="space-y-2">
                        <Input label={t('timeOffRequests.declineNote')} value={note} maxLength={240} disabled={working} onChange={(e) => setNote(e.target.value)} />
                        <div className="flex flex-wrap gap-2">
                            <Button type="button" size="sm" variant="outline" disabled={working} isLoading={working}
                                onClick={() => void decide(request, false)}>{t('timeOffRequests.declineConfirm')}</Button>
                            <Button type="button" size="sm" variant="ghost" disabled={working}
                                onClick={() => { setDeclining(null); setNote(''); }}>{t('timeOffRequests.cancelForm')}</Button>
                        </div>
                    </div> : <div className="flex flex-wrap gap-2">
                        <Button type="button" size="sm" disabled={busy !== null} isLoading={working}
                            onClick={() => void decide(request, true)}>{t('timeOffRequests.approve')}</Button>
                        <Button type="button" size="sm" variant="outline" disabled={busy !== null}
                            onClick={() => { setDeclining(request.id); setNote(''); setProblem(null); }}>{t('timeOffRequests.decline')}</Button>
                    </div>}
                    {mine?.overRule && <AlertBanner variant="warning" compact message={mine.message} action={<Button type="button" size="sm" variant="outline"
                        disabled={working} onClick={() => void decide(request, true, { closeWithBookings: mine.closeWithBookings, confirmOverRule: true })}>
                        {t('scheduleForm.overRuleConfirm')}</Button>} />}
                    {mine && !mine.overRule && !mine.conflicts.total && <AlertBanner variant="danger" compact message={mine.message} />}
                    {mine && !mine.overRule && <ConflictList conflicts={mine.conflicts} timezone={timezone} busy={working}
                        onCloseLater={() => void decide(request, true, { closeWithBookings: true })} />}
                </li>;
            })}
        </ul>
    </section>;
}
