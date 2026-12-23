'use client';

import type { ReactNode } from 'react';

import { DayBars, LoadHeatmap } from './ReportsCharts';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { financeIntlLocale, formatMoney } from '@/lib/finance/financeFormat';
import { formatLocalizedDate } from '@/lib/kyDateFormat';
import type { ReportSection, ReportsResponse } from '@/lib/reports/reportsTypes';

type T = (key: string, fallback?: string) => string;

/** The cheapest plan with each locked section (docs/billing/TARIFFS.md §2). */
const SECTION_PLAN: Record<ReportSection, 'studio' | 'salon'> = {
    money: 'studio', clients: 'studio', services: 'studio', staff: 'salon', load: 'salon', filters: 'salon',
};

export function useReportFormat() {
    const { t, locale } = useLanguage();
    const intl = financeIntlLocale(locale);
    return {
        t: t as T,
        locale,
        money: (value: number | null | undefined) => (value == null ? '—' : formatMoney(value, locale, t as T)),
        count: (value: number) => new Intl.NumberFormat(intl).format(value),
        percent: (value: number | null | undefined) =>
            value == null ? '—' : new Intl.NumberFormat(intl, { style: 'percent', maximumFractionDigits: 1 }).format(value),
        day: (date: string) =>
            formatLocalizedDate(new Date(`${date}T00:00:00Z`), locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }),
        fill: (template: string, values: Record<string, string | number>) =>
            Object.entries(values).reduce((text, [name, value]) => text.split(`{${name}}`).join(String(value)), template),
    };
}

export function ReportCard({ title, description, children, testId }: { title: string; description?: string; children: ReactNode; testId?: string }) {
    return (
        <section className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5" data-testid={testId}>
            <header>
                <h2 className="type-section-title text-[var(--text-primary)]">{title}</h2>
                {description ? <p className="type-caption mt-1 text-[var(--text-secondary)]">{description}</p> : null}
            </header>
            {children}
        </section>
    );
}

export function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'warning' }) {
    return (
        <div className="min-w-0 break-words rounded-[var(--radius-control)] bg-[var(--surface-raised)] px-2.5 py-2.5 min-[360px]:px-3">
            <dt className="text-xs text-[var(--text-secondary)] min-[360px]:text-sm">{label}</dt>
            <dd className={tone === 'warning' ? 'text-xl font-semibold text-[var(--status-warning-text,var(--text-primary))]' : 'text-xl font-semibold text-[var(--text-primary)]'}>{value}</dd>
            {hint ? <dd className="mt-0.5 text-xs text-[var(--text-muted)] min-[360px]:text-sm">{hint}</dd> : null}
        </div>
    );
}

function Stats({ children }: { children: ReactNode }) {
    return <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">{children}</dl>;
}

/** A section the plan does not open: a short card with the plan and a link to the tariffs. */
export function LockedCard({ section, title }: { section: ReportSection; title: string }) {
    const f = useReportFormat();
    return (
        <ReportCard title={title} testId={`reports-locked-${section}`}>
            <p className="type-body text-[var(--text-secondary)]">
                {f.fill(f.t('reports.locked.title'), { plan: f.t(`reports.plan.${SECTION_PLAN[section]}`) })}. {f.t('reports.locked.text')}
            </p>
            <Link href="/dashboard/billing" className="type-label font-medium text-[var(--accent-primary)] hover:underline">
                {f.t('reports.locked.action')}
            </Link>
        </ReportCard>
    );
}

export function LockedFiltersNote() {
    const f = useReportFormat();
    return (
        <p className="type-caption text-[var(--text-secondary)]" data-testid="reports-locked-filters">
            {f.fill(f.t('reports.locked.filters'), { plan: f.t('reports.plan.salon') })}{' '}
            <Link href="/dashboard/billing" className="font-medium text-[var(--accent-primary)] hover:underline">{f.t('reports.locked.action')}</Link>
        </p>
    );
}

function Empty({ text }: { text: string }) {
    return <EmptyState compact title={text} />;
}

export function BookingsSection({ bookings }: { bookings: ReportsResponse['bookings'] }) {
    const f = useReportFormat();
    const unknown = bookings.total - bookings.online - bookings.staffMade;
    return (
        <ReportCard title={f.t('reports.section.bookings')} testId="reports-bookings">
            {bookings.total === 0 ? <Empty text={f.t('reports.bookings.empty')} /> : (
                <>
                    <Stats>
                        <Stat label={f.t('reports.bookings.total')} value={f.count(bookings.total)} />
                        <Stat label={f.t('reports.bookings.done')} value={f.count(bookings.done)} />
                        <Stat label={f.t('reports.bookings.upcoming')} value={f.count(bookings.upcoming)} hint={f.t('reports.bookings.upcomingHint')} />
                        <Stat label={f.t('reports.bookings.cancelled')} value={f.count(bookings.cancelled)} />
                        <Stat label={f.t('reports.bookings.noShow')} value={f.count(bookings.noShow)} />
                        <Stat label={f.t('reports.bookings.noShowRate')} value={f.percent(bookings.noShowRate)} />
                        <Stat label={f.t('reports.bookings.notClosed')} value={f.count(bookings.notClosed)}
                            hint={bookings.notClosed > 0 ? f.t('reports.bookings.notClosedHint') : undefined}
                            tone={bookings.notClosed > 0 ? 'warning' : undefined} />
                        <Stat label={`${f.t('reports.bookings.online')} / ${f.t('reports.bookings.staffMade')}`}
                            value={`${f.count(bookings.online)} / ${f.count(bookings.staffMade)}`}
                            hint={unknown > 0 ? f.fill(f.t('reports.bookings.sourceUnknown'), { count: f.count(unknown) }) : undefined} />
                    </Stats>
                    <DayBars
                        ariaLabel={f.t('reports.bookings.chart')}
                        bars={bookings.byDay.map((day) => ({
                            date: day.date, value: day.total, secondary: day.done,
                            label: `${f.day(day.date)}: ${f.t('reports.bookings.total')} ${f.count(day.total)}, ${f.t('reports.bookings.done')} ${f.count(day.done)}`,
                        }))}
                    />
                </>
            )}
        </ReportCard>
    );
}

export function MoneySection({ money }: { money: NonNullable<ReportsResponse['money']> }) {
    const f = useReportFormat();
    return (
        <ReportCard title={f.t('reports.section.money')} description={f.t('reports.money.turnoverHint')} testId="reports-money">
            {money.visits === 0 && money.turnover === 0 ? <Empty text={f.t('reports.money.empty')} /> : (
                <>
                    <Stats>
                        <Stat label={f.t('reports.money.turnover')} value={f.money(money.turnover)} />
                        <Stat label={f.t('reports.money.visits')} value={f.count(money.visits)} hint={f.t('reports.money.visitsHint')} />
                        <Stat label={f.t('reports.money.avgCheck')} value={f.money(money.avgCheck)} />
                    </Stats>
                    <DayBars
                        ariaLabel={f.t('reports.money.chart')}
                        bars={money.byDay.map((day) => ({ date: day.date, value: day.turnover, label: `${f.day(day.date)}: ${f.money(day.turnover)}` }))}
                    />
                </>
            )}
        </ReportCard>
    );
}

export function ClientsSection({ clients, onOpenClient }: { clients: NonNullable<ReportsResponse['clients']>; onOpenClient: (key: string) => void }) {
    const f = useReportFormat();
    return (
        <ReportCard title={f.t('reports.section.clients')} testId="reports-clients">
            {clients.served === 0 ? <Empty text={f.t('reports.clients.empty')} /> : (
                <Stats>
                    <Stat label={f.t('reports.clients.served')} value={f.count(clients.served)} hint={f.t('reports.clients.servedHint')} />
                    <Stat label={f.t('reports.clients.new')} value={f.count(clients.new)} />
                    <Stat label={f.t('reports.clients.returning')} value={f.count(clients.returning)} />
                    <Stat label={f.t('reports.clients.returningRate')} value={f.percent(clients.returningRate)} />
                </Stats>
            )}
            <div className="space-y-2">
                <h3 className="type-label text-[var(--text-primary)]">{f.t('reports.clients.lapsed')}</h3>
                <p className="type-caption text-[var(--text-secondary)]">{f.t('reports.clients.lapsedHint')}</p>
                {clients.lapsed.length === 0 ? <p className="type-body text-[var(--text-muted)]">{f.t('reports.clients.lapsedEmpty')}</p> : (
                    <ul className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-control)] border border-[var(--border-subtle)]">
                        {clients.lapsed.map((client) => {
                            const name = client.name || f.t('reports.clients.noName');
                            return (
                                <li key={client.key}>
                                    <button
                                        type="button"
                                        data-testid="reports-lapsed-row"
                                        onClick={() => onOpenClient(client.key)}
                                        aria-label={f.fill(f.t('reports.clients.openCard'), { name })}
                                        className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-2 gap-y-0.5 px-3 py-2.5 text-left transition hover:bg-[var(--surface-elevated)]"
                                    >
                                        <span className="type-label text-[var(--text-primary)]">{name}</span>
                                        <span className="type-caption text-[var(--text-secondary)]">
                                            {f.fill(f.t('reports.clients.lapsedLast'), { date: f.day(client.lastVisit) })} · {f.fill(f.t('reports.clients.lapsedVisits'), { count: client.visits })}
                                        </span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>
        </ReportCard>
    );
}

function Bar({ value, max }: { value: number; max: number }) {
    return (
        <span className="block h-1.5 w-full rounded-full bg-[var(--surface-raised)]" aria-hidden="true">
            <span className="block h-1.5 rounded-full bg-[var(--accent-primary)]" style={{ width: `${max > 0 ? (value / max) * 100 : 0}%` }} />
        </span>
    );
}

export function ServicesSection({ services }: { services: NonNullable<ReportsResponse['services']> }) {
    const f = useReportFormat();
    const max = Math.max(0, ...services.map((service) => service.turnover));
    return (
        <ReportCard title={f.t('reports.section.services')} testId="reports-services">
            {services.length === 0 ? <Empty text={f.t('reports.services.empty')} /> : (
                <table className="stack-table w-full text-sm">
                    <thead className="type-caption text-left text-[var(--text-secondary)]">
                        <tr>
                            <th scope="col" className="pb-2 font-normal">{f.t('reports.services.name')}</th>
                            <th scope="col" className="pb-2 pl-3 text-right font-normal">{f.t('reports.money.visits')}</th>
                            <th scope="col" className="pb-2 pl-3 text-right font-normal">{f.t('reports.money.turnover')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {services.map((service, index) => (
                            <tr key={`${service.serviceId ?? 'typed'}-${index}`} className="border-t border-[var(--border-subtle)]">
                                <td className="py-2 pr-3">
                                    <span className="block text-[var(--text-primary)]">{service.name}</span>
                                    <Bar value={service.turnover} max={max} />
                                </td>
                                <td data-label={f.t('reports.money.visits')} className="py-2 text-right tabular-nums">{f.count(service.visits)}</td>
                                <td data-label={f.t('reports.money.turnover')} className="whitespace-nowrap py-2 pl-3 text-right tabular-nums">{f.money(service.turnover)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </ReportCard>
    );
}

export function StaffSection({ staff }: { staff: NonNullable<ReportsResponse['staff']> }) {
    const f = useReportFormat();
    return (
        <ReportCard title={f.t('reports.section.staff')} testId="reports-staff">
            {staff.length === 0 ? <Empty text={f.t('reports.staff.empty')} /> : (
                <div className="overflow-x-auto">
                    <table className="stack-table w-full min-w-[36rem] text-sm">
                        <thead className="type-caption text-left text-[var(--text-secondary)]">
                            <tr>
                                <th scope="col" className="pb-2 font-normal">{f.t('reports.staff.name')}</th>
                                <th scope="col" className="pb-2 text-right font-normal">{f.t('reports.money.visits')}</th>
                                <th scope="col" className="pb-2 text-right font-normal">{f.t('reports.money.turnover')}</th>
                                <th scope="col" className="pb-2 text-right font-normal">{f.t('reports.money.avgCheck')}</th>
                                <th scope="col" className="pb-2 text-right font-normal">{f.t('reports.staff.noShow')}</th>
                                <th scope="col" className="pb-2 text-right font-normal">{f.t('reports.staff.returning')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {staff.map((row) => (
                                <tr key={row.staffId} className="border-t border-[var(--border-subtle)]">
                                    <td className="py-2 pr-3 font-medium text-[var(--text-primary)] sm:font-normal">{row.name || '—'}</td>
                                    <td data-label={f.t('reports.money.visits')} className="py-2 text-right tabular-nums">{f.count(row.visits)}</td>
                                    <td data-label={f.t('reports.money.turnover')} className="py-2 text-right tabular-nums">{f.money(row.turnover)}</td>
                                    <td data-label={f.t('reports.money.avgCheck')} className="py-2 text-right tabular-nums">{f.money(row.avgCheck)}</td>
                                    <td data-label={f.t('reports.staff.noShow')} className="py-2 text-right tabular-nums">{f.count(row.noShow)} · {f.percent(row.noShowRate)}</td>
                                    <td data-label={f.t('reports.staff.returning')} className="py-2 text-right tabular-nums">{f.percent(row.returningRate)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </ReportCard>
    );
}

export function LoadSection({ load }: { load: NonNullable<ReportsResponse['load']> }) {
    const f = useReportFormat();
    const total = load.cells.reduce((sum, cell) => sum + cell.visits, 0);
    return (
        <ReportCard title={f.t('reports.section.load')} description={f.t('reports.load.hint')} testId="reports-load">
            {total === 0 ? <Empty text={f.t('reports.load.empty')} /> : (
                <LoadHeatmap
                    cells={load.cells}
                    hourFrom={load.hourFrom}
                    hourTo={load.hourTo}
                    weekdayLabel={(weekday) => f.t(`reports.weekday.${weekday}`)}
                    cellLabel={(cell) => f.fill(f.t('reports.load.cell'), { day: f.t(`reports.weekday.${cell.weekday}`), hour: cell.hour, count: cell.visits })}
                    lessLabel={f.t('reports.load.less')}
                    moreLabel={f.t('reports.load.more')}
                />
            )}
        </ReportCard>
    );
}
