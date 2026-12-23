'use client';



import type { BranchOption, FinancePreliminary, Period, StaffStat, TotalStats } from './allStaffFinanceStatsTypes';

import { FinancePeriodPicker } from '@/components/finance/FinancePeriodPicker';
import Link from '@/components/ui/IntentLink';
import { formatMoney, formatPercentOf } from '@/lib/finance/financeFormat';
import { salonShareWithConsumables } from '@/lib/finance/financeTexts';


const PERIODS: readonly Period[] = ['day', 'month', 'year'];

function StaffStatus({
    period,
    stat,
    t,
}: {
    period: Period;
    stat: StaffStat;
    t: (key: string, fallback?: string) => string;
}) {
    if (period === 'day') {
        return (
            <div className="flex items-center gap-2">
                {stat.openShiftsCount > 0 ? (
                    <>
                        <span className="inline-flex h-2 w-2 rounded-full bg-[var(--status-success)]"></span>
                        <span className="text-xs text-[var(--status-success-text)]">
                            {t('finance.staffStats.status.open', 'Открыта')}
                        </span>
                    </>
                ) : stat.closedShiftsCount > 0 ? (
                    <>
                        <span className="inline-flex h-2 w-2 rounded-full bg-[var(--border-strong)]"></span>
                        <span className="text-xs text-[var(--text-secondary)]">
                            {t('finance.staffStats.status.closed', 'Закрыта')}
                        </span>
                    </>
                ) : (
                    <>
                        <span className="inline-flex h-2 w-2 rounded-full bg-amber-400"></span>
                        <span className="text-xs text-[var(--status-warning-text)]">
                            {t('finance.staffStats.status.noShift', 'Нет смены')}
                        </span>
                    </>
                )}
            </div>
        );
    }

    return (
        <span
            className={`inline-flex items-center px-2 py-1 rounded-full text-xs font-medium ${
                stat.isActive
                    ? 'bg-[var(--status-success-soft)] text-[var(--status-success-text)]'
                    : 'bg-[var(--surface-raised)] text-[var(--text-secondary)]'
            }`}
        >
            {stat.isActive
                ? t('finance.staffStats.status.active', 'Активен')
                : t('finance.staffStats.status.inactive', 'Неактивен')}
        </span>
    );
}

export function AllStaffFinanceStatsFilters({
    period,
    date,
    branchId,
    branches,
    loading,
    onPeriodChange,
    onDateChange,
    onBranchChange,
    onRefresh,
    t,
}: {
    period: Period;
    date: string;
    branchId: string | 'all';
    branches: BranchOption[];
    loading: boolean;
    onPeriodChange: (value: Period) => void;
    onDateChange: (value: string) => void;
    onBranchChange: (value: string | 'all') => void;
    onRefresh: () => void;
    t: (key: string, fallback?: string) => string;
}) {
    return (
        // The site's shared period picker (tabs, arrows, calendar), as on the master's page and in the app.
        <FinancePeriodPicker
            period={period}
            periods={PERIODS}
            anchor={date}
            loading={loading}
            onPeriodChange={onPeriodChange}
            onAnchorChange={onDateChange}
            onRefresh={onRefresh}
            t={t}
        >
            {branches.length > 0 && (
                <select
                    value={branchId}
                    onChange={(event) => onBranchChange(event.target.value as string | 'all')}
                    aria-label={t('finance.branch', 'Филиал')}
                    className="h-11 px-3 rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] text-sm text-[var(--text-primary)]"
                >
                    <option value="all">{t('finance.branch.all', 'Все филиалы')}</option>
                    {branches.map((branch) => (
                        <option key={branch.id} value={branch.id}>
                            {branch.name}
                        </option>
                    ))}
                </select>
            )}
        </FinancePeriodPicker>
    );
}

export function AllStaffFinanceStatsTotals({
    totalStats,
    periodLabel,
    locale,
    t,
}: {
    totalStats: TotalStats;
    periodLabel: string;
    locale: string;
    t: (key: string, fallback?: string) => string;
}) {
    // Turnover is what clients paid for services; the shares are percents of it (docs/FINANCE_RULES.md),
    // the same basis as the app. Consumables are paid on top and go to the salon.
    const shareOfTurnover = (value: number) => formatPercentOf(value, totalStats.totalAmount, locale);
    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 text-[var(--text-primary)] sm:p-6">
                <div className="text-xs uppercase tracking-wide text-[var(--text-muted)] mb-2">
                    {t('finance.turnover', 'Выручка')}
                </div>
                <div className="text-xl sm:text-2xl font-bold">{formatMoney(totalStats.totalAmount, locale, t)}</div>
                <div className="text-xs text-[var(--text-muted)] mt-1">
                    {t('finance.consumablesRevenue', 'Расходники')}: {formatMoney(totalStats.totalConsumables, locale, t)}
                </div>
                <div className="text-xs text-[var(--text-muted)] mt-1">{periodLabel}</div>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 text-[var(--text-primary)] sm:p-6">
                <div className="text-xs uppercase tracking-wide text-[var(--text-muted)] mb-2">
                    {t('finance.toEmployees', 'Сотрудникам')}
                </div>
                <div className="text-xl sm:text-2xl font-bold">{formatMoney(totalStats.totalMaster, locale, t)}</div>
                <div className="text-xs text-[var(--text-muted)] mt-1">
                    {shareOfTurnover(totalStats.totalMaster)} {t('finance.share.split', 'от выручки')}
                </div>
                {(totalStats.totalTopup ?? 0) > 0 && (
                    <div className="text-xs text-[var(--text-muted)] mt-1">
                        {t('finance.topup.owner', 'Бизнес доплачивает до минимума')}: {formatMoney(totalStats.totalTopup, locale, t)}
                    </div>
                )}
                {(totalStats.totalTips ?? 0) > 0 && (
                    <div className="text-xs text-[var(--text-muted)] mt-1">
                        {t('finance.tips', 'Чаевые')}: {formatMoney(totalStats.totalTips, locale, t)}
                    </div>
                )}
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 text-[var(--text-primary)] sm:p-6">
                <div className="text-xs uppercase tracking-wide text-[var(--text-muted)] mb-2">
                    {t('finance.toBusiness', 'Бизнесу')}
                </div>
                <div className="text-xl sm:text-2xl font-bold">{formatMoney(totalStats.totalSalon, locale, t)}</div>
                <div className="text-xs text-[var(--text-muted)] mt-1">
                    {totalStats.totalSalon < 0
                        ? t('finance.salonNegativeHint', 'Минус: доплату до минимума или скидку по акции бизнес оплатил из своей кассы.')
                        : salonShareWithConsumables(totalStats.totalSalon, totalStats.totalConsumables, totalStats.totalAmount, locale, t)
                            ?? shareOfTurnover(totalStats.totalSalon) + ' ' + t('finance.share.split', 'от выручки')}
                </div>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 text-[var(--text-primary)] sm:p-6">
                <div className="text-xs uppercase tracking-wide text-[var(--text-muted)] mb-2">{t('finance.shifts', 'Смены')}</div>
                <div className="text-xl sm:text-2xl font-bold">{totalStats.totalShifts}</div>
                <div className="text-xs text-[var(--text-muted)] mt-1">
                    {totalStats.totalOpenShifts > 0 && (
                        <span>
                            {t('finance.shifts.openCount', 'Open: {count}').replace('{count}', String(totalStats.totalOpenShifts))}
                        </span>
                    )}
                    {totalStats.totalOpenShifts > 0 && totalStats.totalClosedShifts > 0 && ' • '}
                    {totalStats.totalClosedShifts > 0 && (
                        <span>
                            {t('finance.shifts.closedCount', 'Closed: {count}').replace('{count}', String(totalStats.totalClosedShifts))}
                        </span>
                    )}
                </div>
            </div>
        </div>
    );
}

export function AllStaffFinanceStatsTable({
    staffStats,
    period,
    locale,
    t,
}: {
    staffStats: StaffStat[];
    period: Period;
    locale: string;
    t: (key: string, fallback?: string) => string;
}) {
    return (
        <div className="bg-[var(--surface-card)] rounded-xl shadow-sm border border-[var(--border-subtle)] overflow-hidden">
            <div className="px-4 sm:px-6 py-3 sm:py-4 border-b border-[var(--border-subtle)]">
                <h2 className="text-base sm:text-lg font-semibold text-[var(--text-primary)]">
                    {t('finance.staffStats.title', 'Статистика по сотрудникам')}
                </h2>
            </div>

            <div className="md:hidden divide-y divide-[var(--border-subtle)]">
                {staffStats.length === 0 ? (
                    <div className="px-4 py-8 text-center text-sm text-[var(--text-muted)]">
                        {t('finance.staffStats.noData', 'Нет данных за выбранный период')}
                    </div>
                ) : (
                    staffStats.map((stat) => (
                        <div key={stat.staffId} className="p-4 space-y-3">
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-3">
                                    <div className="flex-shrink-0 h-10 w-10 rounded-full bg-[var(--surface-raised)] flex items-center justify-center">
                                        <span className="text-[var(--accent-text)] font-medium text-sm">
                                            {stat.staffName.charAt(0).toUpperCase()}
                                        </span>
                                    </div>
                                    <div>
                                        <div className="text-sm font-medium text-[var(--text-primary)]">{stat.staffName}</div>
                                        <div className="mt-1">
                                            <StaffStatus period={period} stat={stat} t={t} />
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-3 text-sm">
                                <div>
                                    <div className="text-xs text-[var(--text-muted)] mb-1">
                                        {t('finance.servicesRevenue', 'Услуги')}
                                    </div>
                                    <div className="font-semibold text-[var(--text-primary)]">
                                        {formatMoney(stat.totalAmount, locale, t)}
                                    </div>
                                </div>
                                <div>
                                    <div className="text-xs text-[var(--text-muted)] mb-1">
                                        {t('finance.staffStats.shifts', 'Смены')}
                                    </div>
                                    <div className="font-medium text-[var(--text-primary)]">
                                        {stat.shiftsCount}
                                        {stat.openShiftsCount > 0 && (
                                            <span className="text-xs text-[var(--status-success-text)] ml-1">
                                                ({t('finance.shifts.openCount', 'Open: {count}').replace('{count}', String(stat.openShiftsCount))})
                                            </span>
                                        )}
                                    </div>
                                </div>
                                <div>
                                    <div className="text-xs text-[var(--text-muted)] mb-1">
                                        {t('finance.staffStats.toEmployee', 'Сотруднику')}
                                    </div>
                                    <div className="font-medium text-[var(--status-success-text)]">
                                        {formatMoney(stat.totalMaster, locale, t)}
                                    </div>
                                </div>
                                <div>
                                    <div className="text-xs text-[var(--text-muted)] mb-1">
                                        {t('finance.staffStats.toBusiness', 'Бизнесу')}
                                    </div>
                                    <div className="font-medium text-[var(--accent-text)]">
                                        {formatMoney(stat.totalSalon, locale, t)}
                                    </div>
                                </div>
                            </div>

                            <div className="pt-2">
                                <Link
                                    href={`/dashboard/staff/${stat.staffId}/finance`}
                                    className="flex min-h-11 w-full items-center justify-center px-4 py-2 rounded-lg bg-[var(--ink-fill)] text-[var(--on-ink)] text-sm font-medium hover:bg-[var(--ink-fill-pressed)] transition-colors"
                                >
                                    {t('finance.staffStats.details', 'Детали →')}
                                </Link>
                            </div>
                        </div>
                    ))
                )}
            </div>

            <div className="hidden md:block overflow-x-auto">
                <table className="w-full">
                    <thead className="bg-[var(--surface-raised)] sticky top-0 z-[96]">
                        <tr>
                            <th className="px-6 py-3 text-left text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider">
                                {t('finance.staffStats.employee', 'Сотрудник')}
                            </th>
                            <th className="px-6 py-3 text-right text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider">
                                {t('finance.staffStats.status', 'Статус')}
                            </th>
                            <th className="px-6 py-3 text-right text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider">
                                {t('finance.servicesRevenue', 'Услуги')}
                            </th>
                            <th className="px-6 py-3 text-right text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider">
                                {t('finance.staffStats.toEmployee', 'Сотруднику')}
                            </th>
                            <th className="px-6 py-3 text-right text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider">
                                {t('finance.staffStats.toBusiness', 'Бизнесу')}
                            </th>
                            <th className="px-6 py-3 text-right text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider">
                                {t('finance.staffStats.shifts', 'Смены')}
                            </th>
                            <th className="px-6 py-3 text-right text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider">
                                {t('finance.staffStats.actions', 'Действия')}
                            </th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                        {staffStats.length === 0 ? (
                            <tr>
                                <td colSpan={7} className="px-6 py-8 text-center text-sm text-[var(--text-muted)]">
                                    {t('finance.staffStats.noData', 'Нет данных за выбранный период')}
                                </td>
                            </tr>
                        ) : (
                            staffStats.map((stat) => (
                                <tr key={stat.staffId} className="hover:bg-[var(--surface-raised)] transition-colors">
                                    <td className="px-6 py-4 whitespace-nowrap">
                                        <div className="flex items-center">
                                            <div className="flex-shrink-0 h-10 w-10 rounded-full bg-[var(--surface-raised)] flex items-center justify-center">
                                                <span className="text-[var(--accent-text)] font-medium text-sm">
                                                    {stat.staffName.charAt(0).toUpperCase()}
                                                </span>
                                            </div>
                                            <div className="ml-4">
                                                <div className="text-sm font-medium text-[var(--text-primary)]">
                                                    {stat.staffName}
                                                </div>
                                            </div>
                                        </div>
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap text-right">
                                        <div className="flex justify-end">
                                            <StaffStatus period={period} stat={stat} t={t} />
                                        </div>
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap text-right">
                                        <div className="text-sm font-semibold text-[var(--text-primary)]">
                                            {formatMoney(stat.totalAmount, locale, t)}
                                        </div>
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap text-right">
                                        <div className="text-sm font-medium text-[var(--status-success-text)]">
                                            {formatMoney(stat.totalMaster, locale, t)}
                                        </div>
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap text-right">
                                        <div className="text-sm font-medium text-[var(--accent-text)]">
                                            {formatMoney(stat.totalSalon, locale, t)}
                                        </div>
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap text-right">
                                        <div className="text-sm text-[var(--text-primary)]">{stat.shiftsCount}</div>
                                        {stat.openShiftsCount > 0 && (
                                            <div className="text-xs text-[var(--status-success-text)]">
                                                {t('finance.shifts.openCount', 'Open: {count}').replace('{count}', String(stat.openShiftsCount))}
                                            </div>
                                        )}
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap text-right">
                                        <Link
                                            href={`/dashboard/staff/${stat.staffId}/finance`}
                                            className="text-[var(--accent-text)] hover:text-[var(--text-secondary)] text-sm font-medium"
                                        >
                                            {t('finance.staffStats.details', 'Детали →')}
                                        </Link>
                                    </td>
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

/** Open shifts of the period, apart from the totals: their amounts change until the close. */
export function AllStaffFinancePreliminary({
    preliminary,
    locale,
    t,
}: {
    preliminary: FinancePreliminary | undefined;
    locale: string;
    t: (key: string, fallback?: string) => string;
}) {
    if (!preliminary || preliminary.shifts === 0) return null;
    return (
        <section className="rounded-xl border border-dashed border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] p-4 sm:p-5">
            <h2 className="text-sm sm:text-base font-semibold text-[var(--status-warning-text)]">
                {t('finance.preliminaryTitle', 'Открытые смены (предварительно)')}
                <span className="ml-2 text-xs font-normal">
                    {t('finance.shifts.openCount', 'Открытые: {count}').replace('{count}', String(preliminary.shifts))}
                </span>
            </h2>
            <p className="mt-1 text-xs text-[var(--status-warning-text)]">
                {t('finance.preliminaryHint', 'Смены ещё не закрыты: суммы могут измениться. В итоги выше они не входят.')}
            </p>
            <dl className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm text-[var(--status-warning-text)]">
                <div><dt className="text-xs opacity-80">{t('finance.servicesRevenue', 'Услуги')}</dt><dd className="font-semibold">{formatMoney(preliminary.totalAmount, locale, t)}</dd></div>
                <div><dt className="text-xs opacity-80">{t('finance.toEmployees', 'Сотрудникам')}</dt><dd className="font-semibold">{formatMoney(preliminary.totalMaster, locale, t)}</dd></div>
                <div><dt className="text-xs opacity-80">{t('finance.toBusiness', 'Бизнесу')}</dt><dd className="font-semibold">{formatMoney(preliminary.totalSalon, locale, t)}</dd></div>
                <div><dt className="text-xs opacity-80">{t('finance.tips', 'Чаевые')}</dt><dd className="font-semibold">{formatMoney(preliminary.totalTips, locale, t)}</dd></div>
            </dl>
        </section>
    );
}
