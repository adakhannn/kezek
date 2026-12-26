'use client';

import { useState, type ReactNode } from 'react';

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
 * Nothing is set from today on: the regular week comes first, two empty weeks of days fold.
 */
export default function ScheduleEditor({ staffId, branches, homeBranchId }: {
    staffId: string; branches: { id: string; name: string }[]; homeBranchId: string;
}) {
    const { t } = useLanguage();
    const toast = useToast();
    const endpoint = `/api/staff/${staffId}/schedule`;
    const { snapshot, loading, error, refresh, showPeriod } = useScheduleSnapshot(endpoint);
    const [editing, setEditing] = useState<EffectiveDay | null>(null);
    const unset = snapshot !== null && snapshot.days[0]?.date === snapshot.today && snapshot.days.every(day => day.source === 'unconfigured');

    async function saved(message: string) {
        setEditing(null);
        toast.showSuccess(message);
        await refresh();
    }

    const retry = <Button type="button" size="sm" variant="outline" onClick={() => void refresh()}>{t('scheduleForm.retry')}</Button>;

    const upcoming = unset
        ? <Folded key="days" title={t('scheduleForm.upcomingTitle')}>
            <p className="text-sm text-[var(--text-muted)]">{t('scheduleForm.upcomingHint')}</p>
            <ScheduleDays snapshot={snapshot} branches={branches} homeBranchId={homeBranchId} onEdit={setEditing} announceEmpty={false} />
        </Folded>
        : <section key="upcoming" className="space-y-3">
            <SectionHeader title={t('scheduleForm.upcomingTitle')} description={t('scheduleForm.upcomingHint')} />
            {snapshot && <SchedulePeriodNav snapshot={snapshot} disabled={loading} change={showPeriod} />}
            {error && snapshot && <AlertBanner variant="danger" compact message={error} action={retry} />}
            {!snapshot && loading && <ScheduleDaysSkeleton />}
            {!snapshot && !loading && error && <AlertBanner variant="danger" message={error} action={retry} />}
            {snapshot && <ScheduleDays snapshot={snapshot} branches={branches} homeBranchId={homeBranchId} onEdit={setEditing} />}
        </section>;
    const week = <section key="week" id="week" className="scroll-mt-24 space-y-3">
        <SectionHeader title={t('scheduleForm.weekTitle')} description={t('scheduleForm.weekHint')} />
        {snapshot
            ? <WeekEditor endpoint={endpoint} snapshot={snapshot} branches={branches} homeBranchId={homeBranchId} onSaved={saved} />
            : loading ? <ScheduleDaysSkeleton /> : null}
    </section>;

    return <div className="space-y-8">
        {/* One list with keys: the week keeps what is typed in it when the order turns after the first save. */}
        {unset ? [week, upcoming] : [upcoming, week]}

        <Folded title={t('scheduleForm.moreTitle')}>
            <p className="text-sm text-[var(--text-muted)]">{t('scheduleForm.otherBranchHint')}</p>
            <TimeOffEditor staffId={staffId} timezone={snapshot?.timezone} onChanged={refresh} />
        </Folded>

        {editing && snapshot && <DayEditDialog day={editing} endpoint={endpoint} timeOffEndpoint={`/api/staff/${staffId}/time-off`} revision={snapshot.revision} timezone={snapshot.timezone} today={snapshot.today}
            branches={branches} homeBranchId={homeBranchId} onClose={() => setEditing(null)} onSaved={saved} />}
        <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
    </div>;
}

function Folded({ title, children }: { title: string; children: ReactNode }) {
    return <details className="group rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
        <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold text-[var(--text-primary)]">
            {title}
            <span aria-hidden="true" className="text-[var(--text-muted)] transition-transform group-open:rotate-90">›</span>
        </summary>
        <div className="space-y-4 border-t border-[var(--border-subtle)] px-4 py-4">{children}</div>
    </details>;
}
