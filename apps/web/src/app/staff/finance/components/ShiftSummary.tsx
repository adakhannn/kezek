// apps/web/src/app/staff/finance/components/ShiftSummary.tsx

import type { ShiftCalculations } from '../hooks/useShiftCalculations';
import type { Shift, ShiftItem } from '../types';
import { exportShiftSummaryToCSV } from '../utils/export';
import { shiftSummaryAmounts } from '../utils/summaryAmounts';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import { formatHours, formatMoney, formatMoneyAmount } from '@/lib/finance/financeFormat';

interface ShiftSummaryProps {
    /** The owner looks at a master's shift: «Мастеру» instead of «Ваш заработок». */
    isOwnerView?: boolean;
    calculations: ShiftCalculations;
    shift: Shift | null;
    isOpen: boolean;
    hourlyRate: number | null;
    currentHoursWorked: number | null;
    currentGuaranteedAmount: number | null;
    items: ShiftItem[];
    shiftDate: Date;
}

export function ShiftSummary({
    isOwnerView = false,
    calculations,
    shift,
    isOpen,
    hourlyRate,
    currentHoursWorked,
    currentGuaranteedAmount,
    items,
    shiftDate,
}: ShiftSummaryProps) {
    const { t, locale } = useLanguage();
    const revenue = shiftSummaryAmounts(calculations);
    const currency = t('staff.finance.shift.som', 'сом');
    const tr = t as (key: string, fallback: string) => string;
    const money = (value: number | null | undefined) => formatMoney(value, locale, tr);

    const handleExportSummary = () => {
        exportShiftSummaryToCSV(
            shift,
            {
                displayTotalAmount: calculations.displayTotalAmount,
                masterShare: calculations.masterShare,
                salonShare: calculations.salonShare,
                totalConsumables: calculations.totalConsumables,
            },
            items,
            shiftDate,
            undefined, // staff_name не доступен в типе Shift, передается отдельно если нужно
            t,
            isOwnerView ? 'owner' : 'master',
        );
    };

    return (
        <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
                <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                    {t('staff.finance.summary.title', 'Сводка по смене')}
                </h3>
                {shift && (
                    <Button
                        variant="outline"
                        size="sm"
                        className="shrink-0 whitespace-nowrap"
                        onClick={handleExportSummary}
                        title={t('staff.finance.summary.export', 'Экспорт сводки в CSV')}
                    >
                        <svg className="mr-2 inline h-4 w-4 align-text-bottom" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                        </svg>
                        {t('staff.finance.summary.exportLabel', 'Export')}
                    </Button>
                )}
            </div>
            {shift?.auto_closed && (
                <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800 dark:border-amber-700/60 dark:bg-amber-900/20 dark:text-amber-200">
                    <div>{t('finance.autoClosed', 'Закрыта автоматически — проверьте часы')}</div>
                    <div className="mt-1 font-normal">
                        {isOwnerView
                            ? t('finance.autoClosedHint', 'Мастер не закрыл смену — система закрыла её сама. Проверьте часы и при необходимости исправьте.')
                            : t('finance.autoClosedHintMaster', 'Смену не закрыли вовремя — система закрыла её сама. Если часы неверные, скажите владельцу.')}
                    </div>
                </div>
            )}
            <div className={`grid grid-cols-1 gap-4 ${isOwnerView ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
            {/* Общий оборот */}
            <div className="bg-gradient-to-br from-gray-50 to-gray-100 dark:from-gray-800/50 dark:to-gray-900/50 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
                <div className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-2">
                    {t('finance.turnover', 'Оборот')}
                </div>
                <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                    {formatMoneyAmount(revenue.services, locale)} <span className="text-base text-gray-500">{currency}</span>
                </div>
                <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                    {t('finance.consumablesRevenue', 'Расходники')}: {money(revenue.consumables)}
                </p>
                {calculations.totalDiscount > 0 && (
                    <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                        {t('finance.discount', 'Скидки по акциям (оплачивает бизнес)')}: {money(calculations.totalDiscount)}
                    </p>
                )}
            </div>
            
            {/* Сотруднику */}
            <div className="bg-gradient-to-br from-emerald-50 to-emerald-100 dark:from-emerald-900/20 dark:to-emerald-800/20 rounded-lg border border-emerald-200 dark:border-emerald-800/50 p-4">
                <div className="text-xs uppercase tracking-wide text-emerald-600 dark:text-emerald-400 mb-2">
                    {isOwnerView ? t('finance.toMaster', 'Мастеру') : t('finance.yourEarnings', 'Ваш заработок')}
                </div>
                <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                    {formatMoneyAmount(calculations.masterShare, locale)} <span className="text-base text-emerald-500">{currency}</span>
                </div>
                {calculations.topupAmount > 0 && (
                    <div className="mt-1 text-xs text-emerald-700 dark:text-emerald-300">
                        {isOwnerView ? t('finance.topup.owner', 'Доплата до минимума (из кассы бизнеса)') : t('finance.topup.master', 'Доплата до минимума')}: <span className="font-semibold">{money(calculations.topupAmount)}</span>
                    </div>
                )}
                {calculations.totalTips > 0 && (
                    <div className="mt-1 text-xs text-emerald-700 dark:text-emerald-300" title={t('finance.tipHint', '100% мастеру, не входит в оборот')}>
                        {t('finance.tips', 'Чаевые')}: <span className="font-semibold">{money(calculations.totalTips)}</span>
                    </div>
                )}
                {/* Показываем оплату за выход компактно */}
                {((isOpen && hourlyRate && currentHoursWorked !== null && currentGuaranteedAmount !== null) ||
                    (!isOpen && shift?.hourly_rate && shift.hours_worked !== null && shift.hours_worked !== undefined && shift.guaranteed_amount !== null && shift.guaranteed_amount !== undefined)) && (
                    <div className="mt-2 pt-2 border-t border-emerald-200 dark:border-emerald-800/50">
                        <div className="text-xs text-emerald-600 dark:text-emerald-400">
                            {t('finance.hourlyMinimum', 'Минимум за часы')}: <span className="font-semibold">
                                {money(isOpen ? currentGuaranteedAmount : shift?.guaranteed_amount)}
                            </span>
                        </div>
                        <div className="text-xs text-emerald-600/80 dark:text-emerald-400/80">
                            {t('finance.hourlyMinimumHint', 'если доля меньше, бизнес доплатит до минимума')}
                        </div>
                        <div className="text-xs text-emerald-600 dark:text-emerald-400">
                            {t('finance.worked', 'Отработано')}: <span className="font-semibold">{formatHours(isOpen ? currentHoursWorked : shift?.hours_worked, locale, tr)}</span>
                        </div>
                    </div>
                )}
            </div>
            
            {/* The salon's share is the owner's figure (docs/FINANCE_RULES.md glossary): not on the master's own page. */}
            {isOwnerView && (
            <div className="bg-gradient-to-br from-indigo-50 to-indigo-100 dark:from-indigo-900/20 dark:to-indigo-800/20 rounded-lg border border-indigo-200 dark:border-indigo-800/50 p-4">
                <div className="text-xs uppercase tracking-wide text-indigo-600 dark:text-indigo-400 mb-2">
                    {t('finance.toSalon', 'Бизнесу')}
                </div>
                <div className="text-2xl font-bold text-indigo-600 dark:text-indigo-400">
                    {formatMoneyAmount(calculations.salonShare, locale)} <span className="text-base text-indigo-500">{currency}</span>
                </div>
                {calculations.salonShare < 0 && (
                    <p className="mt-2 text-xs text-indigo-700 dark:text-indigo-300">{t('finance.salonNegativeHint', 'Минус: доплату до минимума или скидку по акции бизнес оплатил из своей кассы.')}</p>
                )}
            </div>
            )}
            </div>
        </div>
    );
}

