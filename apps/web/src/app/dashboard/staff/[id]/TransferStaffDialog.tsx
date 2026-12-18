'use client';

import { NO_SCHEDULE_CONFLICTS, readScheduleConflicts } from '@shared-client/scheduleConflicts';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ConflictList } from '@/components/scheduling/ScheduleConflicts';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';

type Branch = { id: string; name: string };

export default function TransferStaffDialog({
    staffId,
    currentBranchId,
    branches,
    explicitScheduling = false,
}: {
    staffId: string;
    currentBranchId: string;
    branches: Branch[];
    explicitScheduling?: boolean;
}) {
    const { t } = useLanguage();
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [target, setTarget] = useState<string>('');
    const [loading, setLoading] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [conflicts, setConflicts] = useState(NO_SCHEDULE_CONFLICTS);
    // The transfer went through and left bookings outside the moved week (20261231340000): they are listed, the dialog stays.
    const [left, setLeft] = useState(false);

    const otherBranches = branches.filter((branch) => branch.id !== currentBranchId);
    const currentBranch = branches.find((branch) => branch.id === currentBranchId);

    async function submit() {
        setLoading(true);
        setErr(null);
        setConflicts(NO_SCHEDULE_CONFLICTS);

        try {
            if (!target) {
                setErr(t('staff.transfer.errors.selectBranch', 'Выберите филиал'));
                setLoading(false);
                return;
            }

            const res = await fetch(`/api/staff/${encodeURIComponent(staffId)}/transfer`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ target_branch_id: target, expected_branch_id: currentBranchId }),
            });
            const json = await res.json().catch(() => ({ ok: false, error: 'NON_JSON_RESPONSE' }));
            if (!res.ok || !json.ok) {
                setErr(json.message ?? json.error ?? `HTTP_${res.status}`);
                if (res.status === 409) setConflicts(readScheduleConflicts(json));
                setLoading(false);
                return;
            }

            const leftBehind = readScheduleConflicts(json.data);
            if (leftBehind.total) {
                setConflicts(leftBehind);
                setLeft(true);
                setLoading(false);
                router.refresh();
                return;
            }
            setOpen(false);
            router.refresh();
        } catch (error: unknown) {
            setErr(error instanceof Error ? error.message : String(error));
            setLoading(false);
        }
    }

    return (
        <div>
            <Button
                type="button"
                variant="ghost"
                className="rounded-xl bg-white/10 text-white hover:bg-white/20 hover:text-white"
                leadingIcon={
                    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                    </svg>
                }
                onClick={() => {
                    setOpen(true);
                    setTarget('');
                    setErr(null);
                    setConflicts(NO_SCHEDULE_CONFLICTS);
                    setLeft(false);
                }}
            >
                {t('staff.transfer.button', 'Перевести сотрудника')}
            </Button>

            <Dialog
                open={open}
                onClose={() => {
                    if (!loading) setOpen(false);
                }}
                title={t('staff.transfer.title', 'Постоянный перевод сотрудника')}
                description={t('staff.transfer.subtitle', 'Перевести сотрудника в другой филиал на постоянной основе')}
                size="md"
                dismissible={!loading}
                className="max-h-[90vh] overflow-y-auto"
                footer={
                    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                        <Button type="button" variant="secondary" onClick={() => setOpen(false)} disabled={loading}>
                            {t('staff.transfer.cancel', 'Отменить')}
                        </Button>
                        <Button
                            type="button"
                            onClick={submit}
                            disabled={loading || !target || left}
                            isLoading={loading}
                            leadingIcon={
                                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                                </svg>
                            }
                        >
                            {t('staff.transfer.submit', 'Подтвердить перевод')}
                        </Button>
                    </div>
                }
            >
                <div className="space-y-4 sm:space-y-5">
                    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3 sm:p-4">
                        <div className="mb-1 flex items-center gap-2">
                            <svg className="h-4 w-4 text-[var(--text-muted)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                            </svg>
                            <span className="type-label text-[var(--text-secondary)]">
                                {t('staff.transfer.current', 'Текущий филиал:')}
                            </span>
                        </div>
                        <p className="type-section-title text-[var(--text-primary)]">{currentBranch?.name ?? '—'}</p>
                    </div>

                    <div className="space-y-2">
                        <label className="type-label block text-[var(--text-primary)]">
                            {t('staff.transfer.target.label', 'Новый филиал *')}
                        </label>
                        <select
                            className="min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-elevated)] px-4 py-2.5 text-sm text-[var(--text-primary)] transition-colors focus:border-[var(--focus-ring)] focus:outline-none focus:ring-4 focus:ring-[color:color-mix(in_srgb,var(--focus-ring)_20%,transparent)] disabled:cursor-not-allowed disabled:opacity-50"
                            value={target}
                            onChange={(event) => { setTarget(event.target.value); setErr(null); setConflicts(NO_SCHEDULE_CONFLICTS); }}
                            disabled={loading}
                        >
                            <option value="">{t('staff.transfer.target.select', '— выберите филиал —')}</option>
                            {otherBranches.map((branch) => (
                                <option key={branch.id} value={branch.id}>
                                    {branch.name}
                                </option>
                            ))}
                        </select>
                    </div>

                    {explicitScheduling ? <AlertBanner variant="info" message={t('scheduling.transferHint')} /> : null}

                    <AlertBanner
                        variant="warning"
                        title={t('staff.transfer.warning.title', 'Важно:')}
                        message={[
                            t('staff.transfer.warning.permanent', 'Это постоянный перевод — сотрудник будет прикреплен к новому филиалу на постоянной основе'),
                            t('staff.transfer.warning.bookings', 'Будущие бронирования останутся без изменений (при необходимости их нужно будет перенести отдельно)'),
                            t('staff.transfer.warning.history', 'История переводов сохраняется в системе'),
                        ].join(' ')}
                    />

                    {err && !conflicts.total ? <AlertBanner variant="danger" message={err} /> : null}
                    <ConflictList conflicts={conflicts} message={left ? t('staff.transfer.leftBookings') : err ?? undefined} />
                </div>
            </Dialog>
        </div>
    );
}
