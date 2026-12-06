'use client';

import { useEffect, useRef, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { formatMoney } from '@/lib/finance/financeFormat';
import type { StaffPayoutsReport } from '@/lib/finance/payoutsService';

type ApiAnswer<T> = { ok?: boolean; data?: T; message?: string };

/**
 * «Выплачено» / «К выплате» of the signed-in master (GET /api/staff/payouts, 20261218090000).
 * `allTime`: only the amount to pay as of today (a period is at most 366 days).
 */
export function MyPayoutsSummary({ dateFrom, dateTo, allTime = false }: { dateFrom: string; dateTo: string; allTime?: boolean }) {
    const { t, locale } = useLanguage();
    const [report, setReport] = useState<StaffPayoutsReport | null>(null);
    const [failed, setFailed] = useState(false);
    const sequence = useRef(0);

    useEffect(() => {
        if (!dateFrom || !dateTo) return;
        const current = ++sequence.current;
        setFailed(false);
        void (async () => {
            try {
                const response = await fetch(`/api/staff/payouts?${new URLSearchParams({ dateFrom, dateTo }).toString()}`, { cache: 'no-store' });
                const json = (await response.json()) as ApiAnswer<StaffPayoutsReport>;
                if (current !== sequence.current) return;
                if (!response.ok || !json.ok || !json.data) throw new Error('payouts');
                setReport(json.data);
            } catch {
                if (current !== sequence.current) return;
                setReport(null);
                setFailed(true);
            }
        })();
    }, [dateFrom, dateTo]);

    const money = (value: number) => formatMoney(value, locale, (key, fallback) => t(key, fallback));
    if (failed) return <p role="alert" className="text-sm text-red-600 dark:text-red-400">{t('finance.payouts.failed', 'Не удалось загрузить выплаты')}</p>;
    if (!report) return null;
    return (
        <div data-testid="my-payouts" className="grid sm:grid-cols-3 gap-4 text-sm border-t border-gray-200 dark:border-gray-800 pt-3">
            {!allTime && (
                <div className="space-y-1">
                    <div className="text-gray-600 dark:text-gray-400">{t('finance.payouts.paid', 'Выплачено')}</div>
                    <div className="text-lg font-semibold text-gray-900 dark:text-gray-100">{money(report.totals.paid)}</div>
                </div>
            )}
            <div className="space-y-1">
                <div className="text-gray-600 dark:text-gray-400">{t('finance.payouts.toPay', 'К выплате')}</div>
                <div className="text-lg font-semibold text-emerald-700 dark:text-emerald-300">{money(report.totals.outstanding)}</div>
            </div>
            {allTime && <p className="sm:col-span-2 text-xs text-gray-500 dark:text-gray-400">{t('finance.payouts.allTime', '')}</p>}
        </div>
    );
}
