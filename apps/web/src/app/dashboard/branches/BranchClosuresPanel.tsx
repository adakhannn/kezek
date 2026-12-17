'use client';

import { CLOSURE_NOTE_MAX, closureSentences, formatClosureDates, groupClosures, readBranchClosures, type BranchClosures, type ClosureGroup } from '@shared-client/branchClosures';
import { NO_SCHEDULE_CONFLICTS, readScheduleConflicts } from '@shared-client/scheduleConflicts';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { refreshBookingsToDecide } from '@/components/dashboard/useBookingsToDecide';
import { ConflictList } from '@/components/scheduling/ScheduleConflicts';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';

const ENDPOINT = '/api/branches/closures';
const ALL = 'all';

type Payload = { ok?: boolean; message?: string; error?: unknown; data?: Record<string, unknown> };

async function request(method: 'POST' | 'PATCH', body: unknown) {
    const response = await fetch(ENDPOINT, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const payload = (await response.json().catch(() => ({}))) as Payload;
    return { ok: response.ok && payload.ok === true, status: response.status, payload };
}

/**
 * «Закрыть филиал на даты» (docs/EXPLICIT_STAFF_SCHEDULES.md): one branch or all of them, the words clients will read, the bookings of these days
 * with the same two ways as for a master, and the list of closed dates with «Открыть». Absent while the server cannot close branches.
 */
export function BranchClosuresPanel({ branches }: { branches: { id: string; name: string }[] }) {
    const { t, locale } = useLanguage();
    const [closures, setClosures] = useState<BranchClosures | null>(null);
    const [failed, setFailed] = useState(false);
    const [branchId, setBranchId] = useState(branches.length === 1 ? branches[0].id : ALL);
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [note, setNote] = useState('');
    const [review, setReview] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [conflicts, setConflicts] = useState(NO_SCHEDULE_CONFLICTS);
    const [opening, setOpening] = useState<string | null>(null);
    const inFlight = useRef(false);

    const load = useCallback(async () => {
        try {
            const response = await fetch(ENDPOINT, { cache: 'no-store' });
            const payload = (await response.json()) as Payload;
            if (response.ok && payload.ok) {
                setClosures(payload.data?.available === false ? null : readBranchClosures(payload.data));
                setFailed(false);
            // 503: the schedules of this server are off. There is nothing to offer, so nothing is shown.
            } else if (response.status !== 503) setFailed(true);
        } catch { setFailed(true); }
    }, []);
    useEffect(() => { void load(); }, [load]);

    if (failed && !closures) {
        return <AlertBanner variant="warning" message={t('branchClosures.loadError')}
            action={<Button type="button" size="sm" variant="outline" onClick={() => void load()}>{t('branchClosures.retry')}</Button>} />;
    }
    if (!closures || branches.length === 0) return null;

    const { today } = closures;
    const dates = (group: { from: string; to: string }) => formatClosureDates(group.from, group.to, locale);
    const change = (apply: () => void) => { apply(); setReview(false); setError(''); setNotice(''); setConflicts(NO_SCHEDULE_CONFLICTS); };
    const chosenName = branchId === ALL ? t('branchClosures.all') : branches.find((branch) => branch.id === branchId)?.name ?? '';
    const end = to || from;

    async function run(action: () => Promise<void>) {
        if (inFlight.current) return;
        inFlight.current = true;
        setBusy(true); setError(''); setNotice(''); setConflicts(NO_SCHEDULE_CONFLICTS);
        try { await action(); } catch { setError(t('branchClosures.saveError')); } finally { inFlight.current = false; setBusy(false); }
    }

    /** `closeWithBookings`: «Закрыть и решить позже», after the refusal has shown the bookings. */
    const close = (closeWithBookings: boolean) => run(async () => {
        const { ok, status, payload } = await request('POST', {
            branchIds: branchId === ALL ? ALL : [branchId], from, to: end, note: note.trim() || null, ...(closeWithBookings ? { closeWithBookings: true } : {}),
        });
        if (!ok) {
            if (status === 409) setConflicts(readScheduleConflicts(payload));
            setError(payload.message || t('branchClosures.saveError'));
            return;
        }
        const left = Number(payload.data?.openBookings) || 0;
        setNotice(closureSentences(t('branchClosures.closed').replace('{dates}', dates({ from, to: end })), left ? t('scheduleForm.closedLater').replace('{count}', String(left)) : null));
        setReview(false); setFrom(''); setTo(''); setNote('');
        refreshBookingsToDecide();
        await load();
    });

    const open = (group: ClosureGroup) => run(async () => {
        const { ok, payload } = await request('PATCH', { ids: group.ids });
        if (!ok) { setError(payload.message || t('branchClosures.saveError')); return; }
        setOpening(null);
        setNotice(closureSentences(t('branchClosures.opened').replace('{dates}', dates({ from: group.from < today ? today : group.from, to: group.to }))));
        refreshBookingsToDecide();
        await load();
    });

    const submit = () => {
        if (!from || from < today || end < from) { setError(t('branchClosures.invalid')); return; }
        if (!review) { setError(''); setNotice(''); setReview(true); return; }
        void close(false);
    };

    const groups = groupClosures(closures.items);
    const groupName = (group: ClosureGroup) => branches.length > 1 && branches.every((branch) => group.branches.some((item) => item.id === branch.id))
        ? t('branchClosures.all') : group.branches.map((branch) => branch.name).join(', ');

    return (
        <section id="closures" aria-labelledby="branch-closures-title" data-testid="branch-closures"
            className="scroll-mt-24 space-y-4 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 sm:p-6">
            <div className="space-y-1">
                <h2 id="branch-closures-title" className="type-section-title text-[var(--text-primary)]">{t('branchClosures.title')}</h2>
                <p className="text-sm text-[var(--text-secondary)]">{t('branchClosures.hint')}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
                {branches.length > 1 && <div className="sm:col-span-2">
                    <Select label={t('branchClosures.branch')} value={branchId} disabled={busy} onChange={(event) => change(() => setBranchId(event.target.value))}>
                        <option value={ALL}>{t('branchClosures.all')}</option>
                        {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                    </Select>
                </div>}
                <Input type="date" label={t('branchClosures.from')} min={today} value={from} disabled={busy}
                    onChange={(event) => change(() => { setFrom(event.target.value); if (to && to < event.target.value) setTo(event.target.value); })} />
                <Input type="date" label={t('branchClosures.to')} min={from || today} value={end} disabled={busy} onChange={(event) => change(() => setTo(event.target.value))} />
                <div className="sm:col-span-2">
                    <Input label={t('branchClosures.note')} placeholder={t('branchClosures.notePlaceholder')} maxLength={CLOSURE_NOTE_MAX} value={note} disabled={busy}
                        onChange={(event) => change(() => setNote(event.target.value))} />
                </div>
            </div>
            {review && <div role="status" className="space-y-1 rounded-[var(--radius-md)] bg-[var(--surface-raised)] p-3 text-sm" data-testid="branch-closures-review">
                <p className="font-semibold text-[var(--text-primary)]">{closureSentences(t('branchClosures.review').replace('{branch}', chosenName).replace('{dates}', dates({ from, to: end })))}</p>
                <p className="text-[var(--text-secondary)]">{t('branchClosures.reviewHint')}</p>
            </div>}
            <div className="flex flex-wrap gap-2">
                <Button type="button" variant={review ? 'danger' : 'primary'} disabled={busy} isLoading={busy && review} onClick={submit}>
                    {t(!review ? 'branchClosures.next' : branchId === ALL ? 'branchClosures.confirmAll' : 'branchClosures.confirm')}
                </Button>
                {review && <Button type="button" variant="ghost" disabled={busy} onClick={() => change(() => undefined)}>{t('branchClosures.back')}</Button>}
            </div>
            <ConflictList conflicts={conflicts} withStaff busy={busy} message={error} onCloseLater={review ? () => void close(true) : undefined} />
            {error && !conflicts.total && <AlertBanner variant="danger" compact message={error} />}
            {notice && <AlertBanner variant="success" compact message={notice} />}

            <div className="space-y-2">
                <h3 className="font-semibold text-[var(--text-primary)]">{t('branchClosures.listTitle')}</h3>
                {groups.length === 0 ? <p className="text-sm text-[var(--text-muted)]">{t('branchClosures.empty')}</p> : (
                    <ul className="divide-y divide-[var(--border-subtle)]">
                        {groups.map((group) => (
                            <li key={group.key} className="space-y-2 py-3" data-testid="branch-closure">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="min-w-0 space-y-0.5 text-sm">
                                        <p className="font-semibold text-[var(--text-primary)]">
                                            {dates(group)}{group.from <= today && <span className="ml-2"><Badge variant="warning">{t('branchClosures.now')}</Badge></span>}
                                        </p>
                                        {branches.length > 1 && <p className="break-words text-[var(--text-secondary)]">{groupName(group)}</p>}
                                        {group.note && <p className="break-words text-[var(--text-muted)]">{group.note}</p>}
                                    </div>
                                    {opening !== group.key && <Button type="button" variant="outline" disabled={busy} onClick={() => setOpening(group.key)}>{t('branchClosures.open')}</Button>}
                                </div>
                                {opening === group.key && <div className="space-y-2" role="group" aria-label={t('branchClosures.open')}>
                                    <p className="text-sm text-[var(--text-secondary)]">{t(group.from < today ? 'branchClosures.openReviewStarted' : 'branchClosures.openReview')}</p>
                                    <div className="flex flex-wrap gap-2">
                                        <Button type="button" disabled={busy} isLoading={busy} onClick={() => void open(group)}>{t('branchClosures.openConfirm')}</Button>
                                        <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpening(null)}>{t('branchClosures.openBack')}</Button>
                                    </div>
                                </div>}
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </section>
    );
}
