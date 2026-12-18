'use client';

import { useRef, useState } from 'react';

import { DayEditDialog } from './DayEditDialog';
import { ScheduleDays, ScheduleDaysSkeleton, SchedulePeriodNav, useScheduleSnapshot } from './ScheduleCalendar';
import TimeOffEditor from './TimeOffEditor';
import { WeekEditor } from './WeekEditor';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { ToastContainer } from '@/components/ui/Toast';
import { useToast } from '@/hooks/useToast';
import type { EffectiveDay } from '@/lib/scheduling/model';

/**
 * The manager's schedule page of one master, in the order of the jobs: see the coming days and
 * change one date (click a day), set the regular week, then absences and other branches.
 */
export default function ScheduleEditor({ staffId, branches, homeBranchId }: {
    staffId: string; branches: { id: string; name: string }[]; homeBranchId: string;
}) {
    const { t } = useLanguage();
    const toast = useToast();
    const endpoint = `/api/staff/${staffId}/schedule`;
    const { snapshot, loading, error, refresh, showPeriod } = useScheduleSnapshot(endpoint);
    const [editing, setEditing] = useState<EffectiveDay | null>(null);
    const weekRef = useRef<HTMLElement | null>(null);

    async function saved(message: string) {
        setEditing(null);
        toast.showSuccess(message);
        await refresh();
    }

    const retry = <Button type="button" size="sm" variant="outline" onClick={() => void refresh()}>{t('scheduleForm.retry')}</Button>;

    return <div className="space-y-8">
        <section className="space-y-3">
            <SectionHeader title={t('scheduleForm.upcomingTitle')} description={t('scheduleForm.upcomingHint')} />
            {snapshot && <SchedulePeriodNav snapshot={snapshot} disabled={loading} change={showPeriod} />}
            {error && snapshot && <AlertBanner variant="danger" compact message={error} action={retry} />}
            {!snapshot && loading && <ScheduleDaysSkeleton />}
            {!snapshot && !loading && error && <AlertBanner variant="danger" message={error} action={retry} />}
            {snapshot && <ScheduleDays snapshot={snapshot} branches={branches} homeBranchId={homeBranchId} onEdit={setEditing}
                emptyAction={<Button type="button" size="sm" variant="outline"
                    onClick={() => weekRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{t('scheduleForm.setWeekAction')}</Button>} />}
        </section>

        <section ref={weekRef} id="week" className="scroll-mt-24 space-y-3">
            <SectionHeader title={t('scheduleForm.weekTitle')} description={t('scheduleForm.weekHint')} />
            {snapshot
                ? <WeekEditor endpoint={endpoint} snapshot={snapshot} branches={branches} homeBranchId={homeBranchId} onSaved={saved} />
                : loading ? <ScheduleDaysSkeleton /> : null}
        </section>

        <details className="group rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
            <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold text-[var(--text-primary)]">
                {t('scheduleForm.moreTitle')}
                <span aria-hidden="true" className="text-[var(--text-muted)] transition-transform group-open:rotate-90">›</span>
            </summary>
            <div className="space-y-4 border-t border-[var(--border-subtle)] px-4 py-4">
                <p className="text-sm text-[var(--text-muted)]">{t('scheduleForm.otherBranchHint')}</p>
                <TimeOffEditor staffId={staffId} timezone={snapshot?.timezone} onChanged={refresh} />
            </div>
        </details>

        {editing && snapshot && <DayEditDialog day={editing} endpoint={endpoint} timeOffEndpoint={`/api/staff/${staffId}/time-off`} revision={snapshot.revision} timezone={snapshot.timezone} today={snapshot.today}
            branches={branches} homeBranchId={homeBranchId} onClose={() => setEditing(null)} onSaved={saved} />}
        <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
    </div>;
}
