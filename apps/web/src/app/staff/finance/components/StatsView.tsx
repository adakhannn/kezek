// apps/web/src/app/staff/finance/components/StatsView.tsx

import { formatInTimeZone } from 'date-fns-tz';

import type { Stats, PeriodKey } from '../types';

import { MyPayoutsSummary } from './MyPayoutsSummary';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { FinanceOffNote, useFinanceOff } from '@/app/_components/sections/FinanceOffNote';
import { useSelectedStaffId } from '@/app/staff/staffSelectionContext';
import { useBusinessTimeZone } from '@/components/BusinessTimeZoneContext';
import { FinancePeriodPicker } from '@/components/finance/FinancePeriodPicker';
import { Card } from '@/components/ui/Card';
import { formatMoney } from '@/lib/finance/financeFormat';

/** The business-local first and last day of the stats period; all time = today only. */
export function statsPayoutRange(period: PeriodKey, date: Date, month: Date, year: number, tz: string, now = new Date()): { dateFrom: string; dateTo: string } {
    if (period === 'day') { const day = formatInTimeZone(date, tz, 'yyyy-MM-dd'); return { dateFrom: day, dateTo: day }; }
    if (period === 'month') {
        const [y, m] = formatInTimeZone(month, tz, 'yyyy-MM').split('-').map(Number);
        const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const ym = String(y) + '-' + String(m).padStart(2, '0');
        return { dateFrom: ym + '-01', dateTo: ym + '-' + String(last).padStart(2, '0') };
    }
    if (period === 'year') return { dateFrom: String(year) + '-01-01', dateTo: String(year) + '-12-31' };
    const today = formatInTimeZone(now, tz, 'yyyy-MM-dd');
    return { dateFrom: today, dateTo: today };
}

const STATS_PERIODS: readonly PeriodKey[] = ['day', 'month', 'year', 'all'];

interface StatsViewProps {
    stats: Stats;
    allShiftsCount: number;
    statsPeriod: PeriodKey;
    onPeriodChange: (period: PeriodKey) => void;
    selectedDate: Date;
    onDateChange: (date: Date) => void;
    selectedMonth: Date;
    onMonthChange: (month: Date) => void;
    selectedYear: number;
    onYearChange: (year: number) => void;
}

export function StatsView({
    stats,
    allShiftsCount,
    statsPeriod,
    onPeriodChange,
    selectedDate,
    onDateChange,
    selectedMonth,
    onMonthChange,
    selectedYear,
    onYearChange,
}: StatsViewProps) {
    const tz = useBusinessTimeZone();
    const { t, locale } = useLanguage();
    const money = (value: number) => formatMoney(value, locale, (key, fallback) => t(key, fallback));
    const payoutRange = statsPayoutRange(statsPeriod, selectedDate, selectedMonth, selectedYear, tz);
    const today = formatInTimeZone(new Date(), tz, 'yyyy-MM-dd');
    // All time starts before any business here: the database names every period without amounts.
    const financeOff = useFinanceOff({ staffId: useSelectedStaffId(), from: statsPeriod === 'all' ? '2020-01-01' : payoutRange.dateFrom, to: payoutRange.dateTo });
    const noAmounts = financeOff.off?.whole === true && stats.totalAmount === 0 && stats.totalMaster === 0;
    // The page keeps a day, a month and a year apart; the picker works with one business-local day anchor.
    const anchor = statsPeriod === 'month'
        ? `${formatInTimeZone(selectedMonth, tz, 'yyyy-MM')}-01`
        : statsPeriod === 'year'
            ? `${selectedYear}-01-01`
            : formatInTimeZone(selectedDate, tz, 'yyyy-MM-dd');
    const changeAnchor = (value: string) => {
        const [year, month, day] = value.split('-').map(Number);
        if (!year) return;
        if (statsPeriod === 'year') onYearChange(year);
        else if (statsPeriod === 'month') onMonthChange(new Date(year, (month || 1) - 1, 1));
        else onDateChange(new Date(year, (month || 1) - 1, day || 1));
    };

    return (
        <Card variant="elevated" className="p-6 space-y-4">
            <div className="flex items-center justify-between mb-2">
                <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                    {t('staff.finance.stats.title', 'Общая статистика по сменам')}
                </h2>
                <div className="text-xs text-gray-500 dark:text-gray-400">
                    {t('staff.finance.stats.totalShifts', 'Всего закрытых смен')}: {allShiftsCount}
                </div>
            </div>
            
            {/* The same period picker as the owner's finance page and the app: tabs, arrows, calendar. */}
            <FinancePeriodPicker
                period={statsPeriod}
                periods={STATS_PERIODS}
                anchor={anchor}
                maxDate={today}
                onPeriodChange={onPeriodChange}
                onAnchorChange={changeAnchor}
                t={(key, fallback) => t(key, fallback)}
                testId="staff-stats-period"
            />

            <FinanceOffNote state={financeOff} />

            {/* The master's own money first: earnings, then what is paid and still to pay. The salon's
                share is the owner's figure (docs/FINANCE_RULES.md glossary), as in the app. */}
            {noAmounts ? null : <div className="grid sm:grid-cols-3 gap-4 text-sm">
                <div data-testid="my-earnings" className="space-y-1 rounded-lg border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-800/50 dark:bg-emerald-900/20">
                    <div className="text-emerald-700 dark:text-emerald-300">{t('finance.yourEarnings', 'Ваш заработок')}</div>
                    <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-300">{money(stats.totalMaster)}</div>
                </div>
                <div className="space-y-1 p-3">
                    <div className="text-gray-600 dark:text-gray-400">{t('finance.turnover', 'Выручка')}</div>
                    <div className="text-lg font-semibold text-gray-900 dark:text-gray-100">{money(stats.totalAmount)}</div>
                </div>
            </div>}
            <MyPayoutsSummary dateFrom={payoutRange.dateFrom} dateTo={payoutRange.dateTo} allTime={statsPeriod === 'all'} />
            {stats.totalLateMinutes > 0 && (
                <div className="mt-3 text-sm text-amber-700 dark:text-amber-300">
                    {t('staff.finance.stats.totalLate', 'Опоздания')}: {stats.totalLateMinutes} {t('staff.finance.shift.minutes', 'мин')}
                </div>
            )}
        </Card>
    );
}

