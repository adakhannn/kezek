'use client';

import { formatInTimeZone } from 'date-fns-tz';

import { StaffFinanceShiftCard } from './StaffFinanceShiftCard';

import { useBusinessTimeZone } from '@/components/BusinessTimeZoneContext';
import { FinancePeriodPicker } from '@/components/finance/FinancePeriodPicker';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { bookingCountForm } from '@/lib/bookingCountForm';
import { formatMoney, formatPercentOf } from '@/lib/finance/financeFormat';
import { formatMinutes, salonShareWithConsumables } from '@/lib/finance/financeTexts';
import type { StaffFinanceStatsPayload, StaffFinanceStatsPeriod } from '@/lib/finance/types';



const STATS_PERIODS = ['day', 'month', 'year'] as const satisfies readonly StaffFinanceStatsPeriod[];

/**
 * The owner's period choice on one master's stats: the site's shared picker (tabs, ‹ day / month / year ›,
 * a calendar and a reload), the same as the owner's finance page, the master's own page and the app.
 */
export function StaffFinanceStatsFilters({
    period,
    date,
    loading,
    onPeriodChange,
    onDateChange,
    onRefresh,
    t,
}: {
    period: StaffFinanceStatsPeriod;
    date: string;
    loading: boolean;
    onPeriodChange: (period: StaffFinanceStatsPeriod) => void;
    onDateChange: (date: string) => void;
    onRefresh: () => void;
    t: (key: string, fallback: string) => string;
}) {
    const tz = useBusinessTimeZone();
    const today = formatInTimeZone(new Date(), tz, 'yyyy-MM-dd');
    return (
        <Card variant="elevated" padding="md">
            <SectionHeader
                title={t('finance.filters.title', 'Finance filters')}
                description={t('finance.filters.description', 'Switch period and refresh the workspace without leaving the screen.')}
            />
            <div className="mt-4">
                <FinancePeriodPicker
                    period={period}
                    periods={STATS_PERIODS}
                    anchor={date}
                    maxDate={today}
                    loading={loading}
                    onPeriodChange={onPeriodChange}
                    onAnchorChange={onDateChange}
                    onRefresh={onRefresh}
                    t={(key, fallback) => t(key, fallback ?? key)}
                    testId="owner-staff-stats-period"
                />
            </div>
        </Card>
    );
}

export function StaffFinanceStatsRefreshing({ t }: { t: (key: string, fallback: string) => string }) {
    return (
        <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
            <svg className="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            <span>{t('finance.loading', 'Loading...')}</span>
        </div>
    );
}

export function StaffFinanceStatsSummary({
    stats,
    period,
    periodLabel,
    locale,
    t,
}: {
    stats: StaffFinanceStatsPayload;
    period: StaffFinanceStatsPeriod;
    periodLabel: string;
    locale: string;
    t: (key: string, fallback: string) => string;
}) {
    // Turnover is what clients paid for services; the shares are percents of it and consumables
    // (100% to the salon) are shown apart (docs/FINANCE_RULES.md), the same as in the app.
    const turnover = stats.totalAmount;
    const topup = stats.totalTopupAmount ?? stats.shifts.reduce((sum, shift) =>
        sum + (shift.topup_amount ?? Math.max(0, shift.guaranteed_amount - (shift.base_master_share ?? shift.master_share))), 0);
    const guaranteeUsed = topup > 0;
    const reviewFlags = [
        stats.totalLateMinutes > 0
            ? `${t('finance.staffStats.late', 'Late')}: ${formatMinutes(stats.totalLateMinutes, t)}`
            : null,
        guaranteeUsed
            ? `${t('finance.flags.guarantee', 'Guarantee top-up')}: ${formatMoney(topup, locale, t)}`
            : null,
    ].filter((value): value is string => Boolean(value));

    return (
        <div className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <Card variant="default" padding="md">
                    <p className="type-label text-[var(--text-secondary)]">{t('finance.staffStats.turnover', 'Turnover')}</p>
                    <p className="type-metric mt-2 text-[var(--text-primary)]">{formatMoney(turnover, locale, t)}</p>
                    <p className="type-caption mt-1 text-[var(--text-muted)]">
                        {stats.totalConsumables > 0
                            ? t('finance.staffStats.consumables', 'Расходники') + ': ' + formatMoney(stats.totalConsumables, locale, t)
                            : periodLabel}
                    </p>
                </Card>

                <Card variant="default" padding="md">
                    <p className="type-label text-[var(--text-secondary)]">{t('finance.staffStats.toEmployee', 'Employee share')}</p>
                    <p className="type-metric mt-2 text-[var(--status-success)]">{formatMoney(stats.totalMaster, locale, t)}</p>
                    <p className="type-caption mt-1 text-[var(--text-muted)]">
                        {formatPercentOf(stats.totalMaster, turnover, locale)} • {t('finance.share.split', 'of turnover')}
                    </p>
                </Card>

                <Card variant="default" padding="md">
                    <p className="type-label text-[var(--text-secondary)]">{t('finance.staffStats.toBusiness', 'Бизнесу')}</p>
                    <p className="type-metric mt-2 text-[var(--accent-text)]">{formatMoney(stats.totalSalon, locale, t)}</p>
                    <p className="type-caption mt-1 text-[var(--text-muted)]">
                        {salonShareWithConsumables(stats.totalSalon, stats.totalConsumables, turnover, locale, t)
                            ?? `${formatPercentOf(stats.totalSalon, turnover, locale)} • ${t('finance.share.split', 'of turnover')}`}
                    </p>
                </Card>

                <Card variant="default" padding="md">
                    <p className="type-label text-[var(--text-secondary)]">{t('finance.guarantees.title', 'Guarantee impact')}</p>
                    <p className="type-metric mt-2 text-[var(--status-warning)]">
                        {formatMoney(guaranteeUsed ? topup : 0, locale, t)}
                    </p>
                    <p className="type-caption mt-1 text-[var(--text-muted)]">
                        {guaranteeUsed
                            ? `${t('finance.guarantees.baseShare', 'Base share')}: ${formatMoney(stats.totalBaseMasterShare, locale, t)}`
                            : t('finance.guarantees.notUsed', 'No guarantee top-up in this period')}
                    </p>
                    {guaranteeUsed ? (
                        <p className="type-caption mt-1 text-[var(--text-muted)]">{t('finance.topup.owner', 'Бизнес доплачивает до минимума')}</p>
                    ) : null}
                </Card>
            </div>

            {(stats.totalTips ?? 0) > 0 ? (
                <p className="type-caption text-[var(--text-secondary)]">
                    {t('finance.tips', 'Чаевые')}: {formatMoney(stats.totalTips ?? 0, locale, t)} ({t('finance.tipHint', '100% мастеру, не входит в выручку')})
                </p>
            ) : null}

            {stats.preliminary && stats.preliminary.shifts > 0 ? (
                <Card variant="default" padding="md">
                    <p className="type-label text-[var(--text-secondary)]">
                        {t('finance.preliminaryTitle', 'Открытые смены (предварительно)')}
                    </p>
                    <p className="type-caption mt-1 text-[var(--text-muted)]">
                        {t('finance.preliminaryHint', 'Смены ещё не закрыты: суммы могут измениться. В итоги выше они не входят.')}
                    </p>
                    <div className="mt-3 grid gap-3 sm:grid-cols-4">
                        <p className="type-caption">{t('finance.staffStats.turnover', 'Turnover')}: <span className="font-semibold">{formatMoney(stats.preliminary.totalAmount, locale, t)}</span></p>
                        <p className="type-caption text-[var(--status-success-text)]">{t('finance.staffStats.toEmployee', 'Employee share')}: <span className="font-semibold">{formatMoney(stats.preliminary.totalMaster, locale, t)}</span></p>
                        <p className="type-caption text-[var(--accent-text)]">{t('finance.staffStats.toBusiness', 'Бизнесу')}: <span className="font-semibold">{formatMoney(stats.preliminary.totalSalon, locale, t)}</span></p>
                        <p className="type-caption">{t('finance.tips', 'Чаевые')}: <span className="font-semibold">{formatMoney(stats.preliminary.totalTips, locale, t)}</span></p>
                    </div>
                </Card>
            ) : null}

            <Card variant="elevated" padding="md">
                <SectionHeader
                    title={t('finance.operational.readout', 'Operational readout')}
                    description={t(
                        'finance.operational.readoutDesc',
                        'Shifts, clients, consumables, late minutes, and review flags for day-to-day financial decisions.',
                    )}
                    badge={<Badge variant={reviewFlags.length > 0 ? 'warning' : 'success'}>{reviewFlags.length > 0 ? t('finance.flags.reviewNeeded', 'Needs review') : t('finance.flags.stable', 'Stable')}</Badge>}
                />

                <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                    <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3">
                        <p className="type-caption text-[var(--text-secondary)]">{t('finance.staffStats.shifts', 'Shifts')}</p>
                        <p className="type-section-title mt-1 text-[var(--text-primary)]">{stats.shiftsCount}</p>
                        <p className="type-caption text-[var(--text-muted)]">
                            {t('finance.shifts.openCount', 'Open: {count}').replace('{count}', String(stats.openShiftsCount))} • {t('finance.shifts.closedCount', 'Closed: {count}').replace('{count}', String(stats.closedShiftsCount))}
                        </p>
                    </div>
                    <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3">
                        <p className="type-caption text-[var(--text-secondary)]">{t('finance.staffStats.clients', 'Clients')}</p>
                        <p className="type-section-title mt-1 text-[var(--text-primary)]">{stats.totalClients}</p>
                    </div>
                    <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3">
                        <p className="type-caption text-[var(--text-secondary)]">{t('finance.staffStats.consumables', 'Consumables')}</p>
                        <p className="type-section-title mt-1 text-[var(--text-primary)]">{formatMoney(stats.totalConsumables, locale, t)}</p>
                    </div>
                    <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3">
                        <p className="type-caption text-[var(--text-secondary)]">{t('finance.staffStats.late', 'Late')}</p>
                        <p className="type-section-title mt-1 text-[var(--text-primary)]">{formatMinutes(stats.totalLateMinutes, t)}</p>
                    </div>
                    <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3">
                        <p className="type-caption text-[var(--text-secondary)]">{t('finance.period.label', 'Period')}</p>
                        <p className="type-body mt-1 text-[var(--text-primary)]">{periodLabel}</p>
                        <p className="type-caption text-[var(--text-muted)]">{t(`finance.period.${period}`, period)}</p>
                    </div>
                </div>

                {reviewFlags.length > 0 ? (
                    <div className="mt-4 flex flex-wrap gap-2">
                        {reviewFlags.map((flag) => (
                            <Badge key={flag} variant="warning" tone="soft">
                                {flag}
                            </Badge>
                        ))}
                    </div>
                ) : null}
            </Card>
        </div>
    );
}

export function StaffFinanceStatsShifts({
    stats,
    locale,
    t,
    onHoursUpdated,
    readOnly = false,
}: {
    stats: StaffFinanceStatsPayload;
    locale: string;
    t: (key: string, fallback: string) => string;
    onHoursUpdated: () => void | Promise<void>;
    readOnly?: boolean;
}) {
    if (stats.shifts.length === 0) {
        return null;
    }

    return (
        <Card variant="default" padding="lg">
            <SectionHeader
                title={t('finance.staffStats.shiftsPeriod', 'Shift ledger')}
                description={t(
                    'finance.staffStats.shiftsPeriodDesc',
                    'Shift-by-shift money flow, guarantee effects, and client-level entries with quick hour corrections.',
                )}
                badge={<Badge variant="neutral">{stats.shifts.length} {t(`finance.staffStats.shiftCount.${bookingCountForm(stats.shifts.length, locale === 'en' || locale === 'ky' ? locale : 'ru')}`, 'shifts')}</Badge>}
            />
            <div className="mt-4 space-y-3">
                {stats.shifts.map((shift) => (
                    <StaffFinanceShiftCard
                        key={shift.id}
                        shift={shift}
                        locale={locale}
                        t={t}
                        onHoursUpdated={onHoursUpdated}
                        readOnly={readOnly}
                    />
                ))}
            </div>
        </Card>
    );
}
