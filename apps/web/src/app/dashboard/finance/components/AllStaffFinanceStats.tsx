'use client';


import {
    AllStaffFinancePreliminary,
    AllStaffFinanceStatsFilters,
    AllStaffFinanceStatsTable,
    AllStaffFinanceStatsTotals,
} from './AllStaffFinanceStatsSections';
import { FinanceCashReportSection } from './FinanceCashReportSection';
import { FinanceCertificatesSection } from './FinanceCertificatesSection';
import { FinancePackagesSection } from './FinancePackagesSection';
import { FinancePayoutsSection } from './FinancePayoutsSection';
import { financePeriodRange } from './financePeriodDate';
import { useAllStaffFinanceStatsData } from './useAllStaffFinanceStatsData';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { FinanceOffNote, useFinanceOff } from '@/app/_components/sections/FinanceOffNote';
import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { formatLocalizedDate } from '@/lib/kyDateFormat';

export default function AllStaffFinanceStats() {
    const { t, locale } = useLanguage();
    const {
        loading,
        period,
        date,
        staffStats,
        totalStats,
        error,
        branches,
        branchId,
        setPeriod,
        setDate,
        setBranchId,
        loadStats,
    } = useAllStaffFinanceStatsData({ t });

    const bizId = useDashboardBizId();
    const range = date ? financePeriodRange(period, date) : { dateFrom: '', dateTo: '' };
    const financeOff = useFinanceOff({ bizId, branchId: branchId === 'all' ? null : branchId, from: range.dateFrom, to: range.dateTo });
    // Days without finance have no sums: zeros of such a period are not a result, so they are not drawn.
    const noAmounts = financeOff.off?.whole === true && (totalStats?.totalShifts ?? 0) === 0;

    const formatPeriodLabel = () => {
        if (period === 'day') {
            return formatLocalizedDate(
                new Date(`${date}T12:00:00`),
                locale,
                {
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric',
                },
            );
        }

        if (period === 'month') {
            const [year, month] = date.split('-');
            return formatLocalizedDate(
                new Date(`${year}-${month}-01`),
                locale,
                {
                    month: 'long',
                    year: 'numeric',
                },
            );
        }

        return date.split('-')[0];
    };

    const filters = (
        <AllStaffFinanceStatsFilters
            period={period} date={date} branchId={branchId} branches={branches} loading={loading}
            onPeriodChange={setPeriod} onDateChange={setDate} onBranchChange={setBranchId}
            onRefresh={() => { void loadStats(); }} t={t}
        />
    );

    if (loading && !totalStats) {
        return (
            <div className="flex items-center justify-center py-12">
                <div className="text-[var(--text-muted)]">{t('finance.loading', 'Загрузка...')}</div>
            </div>
        );
    }

    if (error) {
        return (
            <div className="space-y-4 sm:space-y-6">
                {filters}
                <AlertBanner
                    variant="danger"
                    title={t('finance.error.title', 'Ошибка загрузки статистики')}
                    message={error}
                    action={
                        <Button type="button" variant="danger" size="sm" onClick={() => void loadStats()}>
                            {t('finance.retry', 'Попробовать снова')}
                        </Button>
                    }
                />
            </div>
        );
    }

    if (!totalStats && staffStats.length === 0 && !loading) {
        return (
            <EmptyState
                title={t('finance.empty.title', 'Пока нет данных')}
                description={t('finance.empty.description', 'Статистика появится после первых смен и начислений.')}
                action={
                    <Button type="button" variant="secondary" size="sm" onClick={() => void loadStats()}>
                        {t('finance.refresh', 'Обновить')}
                    </Button>
                }
                compact
            />
        );
    }

    return (
        <div className="space-y-4 sm:space-y-6">
            {filters}

            <FinanceOffNote state={financeOff} />

            {totalStats && !noAmounts && (
                <AllStaffFinanceStatsTotals
                    totalStats={totalStats}
                    periodLabel={formatPeriodLabel()}
                    locale={locale}
                    t={t}
                />
            )}

            <AllStaffFinancePreliminary preliminary={totalStats?.preliminary} locale={locale} t={t} />

            {noAmounts ? null : <AllStaffFinanceStatsTable staffStats={staffStats} period={period} locale={locale} t={t} />}

            <FinanceCashReportSection period={period} date={date} branchId={branchId} locale={locale} t={t} financeOff={financeOff} />

            <FinancePayoutsSection period={period} date={date} branchId={branchId} locale={locale} t={t} />

            <FinancePackagesSection period={period} date={date} branchId={branchId} locale={locale} t={t} />

            <FinanceCertificatesSection period={period} date={date} branchId={branchId} locale={locale} t={t} />
        </div>
    );
}
