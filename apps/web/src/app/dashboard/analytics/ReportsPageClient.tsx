'use client';

import { useId, useState } from 'react';

import {
    BookingsSection, ClientsSection, LoadSection, LockedCard, LockedFiltersNote, MoneySection, ServicesSection, StaffSection,
    useReportFormat,
} from './ReportsSections';
import { WeeklyDigestPanel } from './WeeklyDigestCard';
import { REPORTS_PRESETS, type ReportsPreset } from './reportsPeriod';
import { useReportsData } from './useReportsData';

import { FinanceOffNote, useFinanceOff } from '@/app/_components/sections/FinanceOffNote';
import { ClientCardDialog } from '@/app/dashboard/clients/ClientCardDialog';
import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { formatLocalizedDate } from '@/lib/kyDateFormat';

const CONTROL = 'min-h-11 w-full min-w-0 rounded-[var(--radius-control)] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-2 text-sm text-[var(--text-primary)]';

/** «Отчёты» of the business dashboard (docs/analytics/REPORTS.md): filters, then the sections in the contract's order. */
export default function ReportsPageClient() {
    const f = useReportFormat();
    const bizId = useDashboardBizId();
    const state = useReportsData();
    const [openKey, setOpenKey] = useState<string | null>(null);
    const ids = { from: useId(), to: useId(), branch: useId(), staff: useId() };
    const { data } = state;
    const financeOff = useFinanceOff({
        bizId, branchId: data?.filters.branchId, staffId: data?.filters.staffId, from: data?.period.from ?? '', to: data?.period.to ?? '',
    });
    // Money, services and the masters' turnover come from shifts; without them they are not zero but absent.
    const noAmounts = financeOff.off?.whole === true && !!data?.money && data.money.visits === 0 && data.money.turnover === 0;
    const locked = new Set(data?.locked ?? []);
    const presetLabel = (preset: ReportsPreset) => f.t(`reports.preset.${preset}`);

    return (
        <div className="space-y-5">
            <WeeklyDigestPanel />
            <section className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4" aria-label={f.t('reports.period')}>
                <SegmentedControl
                    ariaLabel={f.t('reports.period')}
                    value={state.preset}
                    onChange={state.setPreset}
                    options={[...REPORTS_PRESETS, 'custom' as const].map((preset) => ({ value: preset, label: presetLabel(preset) }))}
                    wrap
                />
                {state.preset === 'custom' ? (
                    <div className="grid grid-cols-1 items-end gap-3 min-[360px]:grid-cols-2 sm:flex sm:flex-wrap">
                        <div className="min-w-0">
                            <label htmlFor={ids.from} className="type-caption mb-1 block text-[var(--text-secondary)]">{f.t('reports.from')}</label>
                            <input id={ids.from} type="date" value={state.customFrom} onChange={(event) => state.setCustomFrom(event.target.value)} className={CONTROL} />
                        </div>
                        <div className="min-w-0">
                            <label htmlFor={ids.to} className="type-caption mb-1 block text-[var(--text-secondary)]">{f.t('reports.to')}</label>
                            <input id={ids.to} type="date" value={state.customTo} onChange={(event) => state.setCustomTo(event.target.value)} className={CONTROL} />
                        </div>
                        {state.customError ? <p role="alert" className="type-caption col-span-full text-[var(--status-danger-text,var(--text-primary))]">{f.t(state.customError)}</p> : null}
                    </div>
                ) : null}
                {locked.has('filters') ? <LockedFiltersNote /> : (
                    <div className="grid gap-3 sm:flex sm:flex-wrap">
                        {state.branches.length > 1 ? (
                            <div className="min-w-0 sm:max-w-xs">
                                <label htmlFor={ids.branch} className="type-caption mb-1 block text-[var(--text-secondary)]">{f.t('reports.branch')}</label>
                                <select id={ids.branch} value={state.branchId} onChange={(event) => state.setBranchId(event.target.value)} className={CONTROL}>
                                    <option value="">{f.t('reports.allBranches')}</option>
                                    {state.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                                </select>
                            </div>
                        ) : null}
                        {state.staff.length > 0 ? (
                            <div className="min-w-0 sm:max-w-xs">
                                <label htmlFor={ids.staff} className="type-caption mb-1 block text-[var(--text-secondary)]">{f.t('reports.staffFilter')}</label>
                                <select id={ids.staff} value={state.staffId} onChange={(event) => state.setStaffId(event.target.value)} className={CONTROL}>
                                    <option value="">{f.t('reports.allStaff')}</option>
                                    {state.staff.map((member) => (
                                        <option key={member.id} value={member.id}>
                                            {member.inactive ? f.fill(f.t('reports.staffInactive'), { name: member.name }) : member.name}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        ) : null}
                    </div>
                )}
            </section>

            {state.error !== null ? (
                <AlertBanner
                    variant="danger"
                    title={f.t('reports.error')}
                    message={state.error || f.t('reports.errorHint')}
                    action={<Button type="button" variant="danger" size="sm" onClick={state.retry}>{f.t('reports.retry')}</Button>}
                />
            ) : null}

            {!data && state.loading ? (
                <p role="status" className="type-body text-[var(--text-secondary)]">{f.t('reports.loading')}</p>
            ) : null}

            {data ? (
                <div className={state.loading ? 'space-y-5 opacity-60 transition-opacity' : 'space-y-5'} aria-busy={state.loading}>
                    <FinanceOffNote state={financeOff} />
                    <BookingsSection bookings={data.bookings} />
                    {noAmounts ? null : data.money ? <MoneySection money={data.money} /> : <LockedCard section="money" title={f.t('reports.section.money')} />}
                    {data.clients ? <ClientsSection clients={data.clients} onOpenClient={setOpenKey} /> : <LockedCard section="clients" title={f.t('reports.section.clients')} />}
                    {noAmounts ? null : data.services ? <ServicesSection services={data.services} /> : <LockedCard section="services" title={f.t('reports.section.services')} />}
                    {noAmounts ? null : data.staff ? <StaffSection staff={data.staff} /> : <LockedCard section="staff" title={f.t('reports.section.staff')} />}
                    {data.load ? <LoadSection load={data.load} /> : <LockedCard section="load" title={f.t('reports.section.load')} />}
                    {state.loadedAt ? (
                        <p className="type-caption text-[var(--text-muted)]" data-testid="reports-as-of">
                            {f.fill(f.t('reports.asOf'), {
                                time: formatLocalizedDate(new Date(state.loadedAt), f.locale, {
                                    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: data.period.tz,
                                }),
                            })}
                        </p>
                    ) : null}
                </div>
            ) : null}

            {openKey && bizId ? <ClientCardDialog bizId={bizId} clientKey={openKey} onClose={() => setOpenKey(null)} /> : null}
        </div>
    );
}
