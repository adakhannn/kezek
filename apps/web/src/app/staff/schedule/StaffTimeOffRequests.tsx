'use client';

import { timeOffRequestProblem, TIME_OFF_REQUEST_TEXT_MAX, type TimeOffRequestList, type TimeOffRequestStatus } from '@shared-client/timeOffRequests';
import { useCallback, useEffect, useState } from 'react';

import { useSelectedStaffId } from '../staffSelectionContext';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { askTimeOff, fetchTimeOffRequests, requestRangeLabel, STAFF_REQUESTS_ENDPOINT, withdrawTimeOff } from '@/components/scheduling/timeOffRequestsApi';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge, type BadgeVariant } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { staffSelectionHeaders } from '@/lib/staffSelection';

const STATUS_VARIANT: Record<TimeOffRequestStatus, BadgeVariant> = {
    pending: 'warning', approved: 'success', declined: 'danger', cancelled: 'neutral', expired: 'neutral',
};

/**
 * «Попросить выходной» on «Моё расписание» (schedule step 9): the dates and a comment, then «Мои просьбы» with the owner's answer.
 * A pending request can be withdrawn. Approved days show in the schedule below as «Не работает». The block hides itself when the
 * database does not have the feature yet (503).
 */
export default function StaffTimeOffRequests() {
    const { t, locale } = useLanguage();
    const staffId = useSelectedStaffId();
    const [list, setList] = useState<TimeOffRequestList | null>(null);
    const [hidden, setHidden] = useState(false);
    const [loadError, setLoadError] = useState('');
    const [open, setOpen] = useState(false);
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [comment, setComment] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const headerKey = staffId ?? '';

    const load = useCallback(async () => {
        try {
            const read = await fetchTimeOffRequests(STAFF_REQUESTS_ENDPOINT, staffSelectionHeaders(headerKey || null), t('timeOffRequests.loadError'));
            if (!read) { setHidden(true); return; }
            setList(read);
            setLoadError('');
        } catch (cause) {
            setLoadError(cause instanceof Error ? cause.message : t('timeOffRequests.loadError'));
        }
    }, [headerKey, t]);
    useEffect(() => { void load(); }, [load]);

    if (hidden) return null;
    const today = list?.today ?? '';

    async function submit() {
        const problem = timeOffRequestProblem({ from, to: to || from, comment }, today);
        if (problem) { setError(t(`timeOffRequests.invalid.${problem}`)); return; }
        setBusy(true); setError(''); setNotice('');
        try {
            await askTimeOff({ from, to: to || from, comment: comment.trim() || null }, staffSelectionHeaders(headerKey || null), t('timeOffRequests.error'));
            setNotice(t('timeOffRequests.sent').replace('{range}', requestRangeLabel({ from, to: to || from }, locale, today)));
            setOpen(false); setFrom(''); setTo(''); setComment('');
            await load();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : t('timeOffRequests.error'));
        } finally { setBusy(false); }
    }

    async function withdraw(id: string) {
        setBusy(true); setError(''); setNotice('');
        try {
            await withdrawTimeOff(id, staffSelectionHeaders(headerKey || null), t('timeOffRequests.error'));
            setNotice(t('timeOffRequests.withdrawn'));
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : t('timeOffRequests.error'));
        } finally {
            setBusy(false);
            await load();
        }
    }

    return <section aria-labelledby="time-off-ask-title" data-testid="staff-time-off-requests"
        className="space-y-4 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
                <h2 id="time-off-ask-title" className="text-lg font-semibold text-[var(--text-primary)]">{t('timeOffRequests.ask')}</h2>
                <p className="text-sm text-[var(--text-secondary)]">{t('timeOffRequests.askHint')}</p>
            </div>
            {!open && list && <Button type="button" onClick={() => { setOpen(true); setFrom(today); setTo(today); setError(''); setNotice(''); }}>
                {t('timeOffRequests.ask')}</Button>}
        </div>

        {loadError && <AlertBanner variant="warning" compact message={loadError}
            action={<Button type="button" size="sm" variant="outline" onClick={() => void load()}>{t('timeOffRequests.retry')}</Button>} />}

        {open && <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void submit(); }} data-testid="time-off-ask-form">
            <div className="grid gap-3 sm:grid-cols-2">
                <Input type="date" label={t('timeOffRequests.from')} value={from} min={today} disabled={busy} required
                    onChange={(e) => { setFrom(e.target.value); if (!to || to < e.target.value) setTo(e.target.value); setError(''); }} />
                <Input type="date" label={t('timeOffRequests.to')} value={to} min={from || today} disabled={busy} required
                    onChange={(e) => { setTo(e.target.value); setError(''); }} />
            </div>
            <Input label={t('timeOffRequests.comment')} placeholder={t('timeOffRequests.commentPlaceholder')} value={comment}
                maxLength={TIME_OFF_REQUEST_TEXT_MAX} disabled={busy} onChange={(e) => setComment(e.target.value)} />
            <div className="flex flex-wrap gap-2">
                <Button type="submit" isLoading={busy} disabled={busy || !from}>{t('timeOffRequests.send')}</Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => { setOpen(false); setError(''); }}>{t('timeOffRequests.cancelForm')}</Button>
            </div>
        </form>}

        {error && <AlertBanner variant="danger" compact message={error} />}
        {notice && <p role="status" className="text-sm font-semibold text-[var(--status-success)]">{notice}</p>}

        {list && list.items.length > 0 && <div className="space-y-2">
            <h3 className="text-sm font-semibold text-[var(--text-secondary)]">{t('timeOffRequests.mine')}</h3>
            <ul className="space-y-2" data-testid="time-off-my-requests">
                {list.items.map((request) => <li key={request.id} data-status={request.status}
                    className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] px-3 py-2">
                    <div className="min-w-0 flex-1 basis-40 text-sm">
                        <p className="font-medium text-[var(--text-primary)]">{requestRangeLabel(request, locale, list.today)}</p>
                        {request.comment && <p className="break-words text-[var(--text-secondary)]">{request.comment}</p>}
                        {request.note && <p className="break-words text-[var(--text-secondary)]">{t('timeOffRequests.ownerNote').replace('{note}', request.note)}</p>}
                    </div>
                    <Badge variant={STATUS_VARIANT[request.status]}>{t(`timeOffRequests.status.${request.status}`)}</Badge>
                    {request.status === 'pending' && <Button type="button" size="sm" variant="outline" disabled={busy}
                        onClick={() => void withdraw(request.id)}>{t('timeOffRequests.withdraw')}</Button>}
                </li>)}
            </ul>
        </div>}
    </section>;
}
