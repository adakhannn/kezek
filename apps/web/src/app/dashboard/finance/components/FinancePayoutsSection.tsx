'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { Period } from './allStaffFinanceStatsTypes';
import { financePeriodRange } from './financePeriodDate';

import { useDashboardSections } from '@/app/dashboard/components/DashboardBizContext';
import { formatMoney } from '@/lib/finance/financeFormat';
import type { BusinessPayoutsSummary } from '@/lib/finance/payoutsService';

type Translate = (key: string, fallback?: string) => string;
type ApiAnswer<T> = { ok?: boolean; data?: T; message?: string };

/** «Выплаты мастерам» on the business finance page: accrued, paid and to pay per master for the period. */
export function FinancePayoutsSection({ period, date, branchId, locale, t }: {
    period: Period;
    /** The business-local day anchor of the page (YYYY-MM-DD); '' until the server answered. */
    date: string;
    branchId: string | 'all';
    locale: string;
    t: Translate;
}) {
    const financeIsOff = useDashboardSections()?.finance === 'off';
    const [summary, setSummary] = useState<BusinessPayoutsSummary | null>(null);
    const [error, setError] = useState<string | null>(null);
    const sequence = useRef(0);
    const money = (value: number) => formatMoney(value, locale, (key, fallback) => t(key, fallback));

    const load = useCallback(async () => {
        if (!date) return;
        const requestId = ++sequence.current;
        setError(null);
        const { dateFrom, dateTo } = financePeriodRange(period, date);
        const params = new URLSearchParams({ dateFrom, dateTo });
        if (branchId !== 'all') params.set('branchId', branchId);
        try {
            const response = await fetch(`/api/dashboard/finance/payouts?${params.toString()}`, { cache: 'no-store' });
            const json = (await response.json()) as ApiAnswer<BusinessPayoutsSummary>;
            if (requestId !== sequence.current) return;
            if (!response.ok || !json.ok || !json.data) throw new Error(json.message || t('finance.payouts.failed', 'Не удалось загрузить выплаты'));
            setSummary(json.data);
        } catch (value) {
            if (requestId !== sequence.current) return;
            setSummary(null);
            setError(value instanceof Error ? value.message : t('finance.payouts.failed', 'Не удалось загрузить выплаты'));
        }
    }, [period, date, branchId, t]);

    useEffect(() => { void load(); }, [load]);

    const rows = summary?.staff ?? [];
    return (
        <section data-testid="finance-payouts" className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-800 overflow-hidden">
            <div className="px-4 sm:px-6 py-3 sm:py-4 border-b border-gray-200 dark:border-gray-800">
                <h2 className="text-base sm:text-lg font-semibold text-gray-900 dark:text-gray-100">{t('finance.payouts.title', 'Выплаты мастерам')}</h2>
                <p className="text-xs text-gray-500 dark:text-gray-400">{t('finance.payouts.description', '')}</p>
            </div>
            <div className="px-4 sm:px-6 py-4">
                {error ? (
                    <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>
                ) : !summary ? (
                    <div aria-hidden="true" className="h-20 rounded-lg bg-gray-100 dark:bg-gray-800 animate-pulse" />
                ) : rows.length === 0 ? (
                    <p className="text-sm text-gray-500 dark:text-gray-400">{t('finance.payouts.empty', 'За период нет начислений и выплат')}</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="stack-table min-w-full text-sm">
                            <thead>
                                <tr className="text-left text-xs text-gray-500 dark:text-gray-400">
                                    <th className="py-2 pr-3 font-medium">{t('finance.payouts.staff', 'Мастер')}</th>
                                    <th className="py-2 pr-3 font-medium text-right">{t('finance.payouts.accrued', 'Начислено')}</th>
                                    <th className="py-2 pr-3 font-medium text-right">{t('finance.payouts.paid', 'Выплачено')}</th>
                                    <th className="py-2 pr-3 font-medium text-right">{t('finance.payouts.toPay', 'К выплате')}</th>
                                    <th className="py-2" />
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                                {rows.map((row) => (
                                    <tr key={row.staffId}>
                                        <td className="py-2 pr-3 font-medium text-gray-900 dark:text-gray-100 sm:font-normal">
                                            {row.staffName ?? '—'}
                                            {row.openShifts > 0 && <span className="ml-2 text-xs text-amber-700 dark:text-amber-300">({t('finance.preliminary', 'предварительно')})</span>}
                                        </td>
                                        <td data-label={t('finance.payouts.accrued', 'Начислено')} className="py-2 pr-3 text-right">{money(row.accrued)}</td>
                                        <td data-label={t('finance.payouts.paid', 'Выплачено')} className="py-2 pr-3 text-right">{money(row.paid)}</td>
                                        <td data-label={t('finance.payouts.toPay', 'К выплате')} className={`py-2 pr-3 text-right font-semibold ${row.outstanding < 0 ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-300'}`}>{money(row.outstanding)}</td>
                                        <td className="py-2 text-right">
                                            <a href={`/dashboard/staff/${row.staffId}/finance/stats${financeIsOff ? '?past=1' : ''}`} className="inline-flex items-center text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                                                {t('finance.payouts.open', 'Выплаты мастера')}
                                            </a>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </section>
    );
}
