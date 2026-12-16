'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';

import type { Period } from './allStaffFinanceStatsTypes';
import { financePeriodRange } from './financePeriodDate';

import { useDashboardBizId, useDashboardSections } from '@/app/dashboard/components/DashboardBizContext';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { formatMoney } from '@/lib/finance/financeFormat';
import type { VisitPackageFinance, VisitPackageUse } from '@/lib/finance/visitPackageFinanceService';
import { formatLocalizedDate } from '@/lib/kyDateFormat';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

type Translate = (key: string, fallback?: string) => string;
type ApiAnswer<T> = { ok?: boolean; data?: T; message?: string };

/**
 * «Пакеты визитов» on the business finance page: package sales of the period (a line apart from service
 * turnover), the advance still owed in visits, and the visits of the period with an undo for a wrong debit.
 */
export function FinancePackagesSection({ period, date, branchId, locale, t, usesOnly = false }: {
    period: Period;
    /** The business-local day anchor of the page (YYYY-MM-DD); '' until the server answered. */
    date: string;
    branchId: string | 'all';
    locale: string;
    t: Translate;
    /** On the page of the packages: only the visits used and their undo, without the sums of the sales. */
    usesOnly?: boolean;
}) {
    const bizId = useDashboardBizId();
    const sections = useDashboardSections();
    const [report, setReport] = useState<VisitPackageFinance | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [busyUse, setBusyUse] = useState<string | null>(null);
    // The visit being returned to its package: a dialog with a required reason (it goes to the journal).
    const [reverting, setReverting] = useState<VisitPackageUse | null>(null);
    const [reason, setReason] = useState('');
    const [revertError, setRevertError] = useState<string | null>(null);
    const reasonId = useId();
    const sequence = useRef(0);
    const money = (value: number) => formatMoney(value, locale, (key, fallback) => t(key, fallback));
    const failed = t('finance.packages.failed', 'Не удалось загрузить отчёт по пакетам');

    const load = useCallback(async () => {
        if (!date) return;
        const requestId = ++sequence.current;
        setError(null);
        const { dateFrom, dateTo } = financePeriodRange(period, date);
        const params = new URLSearchParams({ dateFrom, dateTo });
        if (branchId !== 'all') params.set('branchId', branchId);
        try {
            const response = await fetch(`/api/dashboard/finance/packages?${params.toString()}`, { cache: 'no-store' });
            const json = (await response.json()) as ApiAnswer<VisitPackageFinance>;
            if (requestId !== sequence.current) return;
            if (!response.ok || !json.ok || !json.data) throw new Error(json.message || failed);
            setReport(json.data);
        } catch (value) {
            if (requestId !== sequence.current) return;
            setReport(null);
            setError(value instanceof Error ? value.message : failed);
        }
    }, [period, date, branchId, failed]);

    useEffect(() => { void load(); }, [load]);

    const openRevert = (use: VisitPackageUse) => {
        setReverting(use);
        setReason('');
        setRevertError(null);
    };
    const closeRevert = () => {
        if (busyUse) return;
        setReverting(null);
    };
    const trimmedReason = reason.trim();
    const reasonValid = trimmedReason.length >= 3;

    const revert = async () => {
        const use = reverting;
        if (!use || !reasonValid) return;
        setBusyUse(use.id);
        setNotice(null);
        setRevertError(null);
        try {
            const response = await fetch(`/api/dashboard/visit-packages/uses/${use.id}/revert`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...bizHeaders(bizId) },
                body: JSON.stringify({ reason: trimmedReason }),
            });
            const json = (await response.json()) as ApiAnswer<unknown>;
            if (!response.ok || !json.ok) throw new Error(json.message || failed);
            setReverting(null);
            setNotice(t('finance.packages.revertedOk', 'Визит возвращён в пакет'));
            await load();
        } catch (value) {
            // The dialog stays open with the reason kept, so a retry needs no retyping.
            setRevertError(value instanceof Error ? value.message : failed);
        } finally {
            setBusyUse(null);
        }
    };

    const payment = (method: string) => t(`finance.payment.${method}`, method);
    const when = (iso: string) => formatLocalizedDate(new Date(iso), locale, { day: 'numeric', month: 'short' }, 'en-GB');
    const empty = report && (usesOnly ? report.uses.length === 0 : report.sales.count === 0 && (report.refunds?.count ?? 0) === 0 && report.uses.length === 0 && report.advanceRemaining === 0 && report.expiredUnused === 0);

    // «Пакеты визитов» is switched off and there is nothing to report: no empty block. Money that exists is always shown.
    if (sections?.visit_packages === 'off' && !error && (!report || empty)) return null;

    return (
        <section data-testid="finance-packages" className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-800 overflow-hidden">
            <div className="px-4 sm:px-6 py-3 sm:py-4 border-b border-gray-200 dark:border-gray-800">
                <h2 className="text-base sm:text-lg font-semibold text-gray-900 dark:text-gray-100">{usesOnly ? t('finance.packages.uses', 'Списания визитов за период') : t('finance.packages.title', 'Пакеты визитов: продажи и аванс')}</h2>
                {usesOnly ? null : <p className="text-xs text-gray-500 dark:text-gray-400">{t('finance.packages.description', '')}</p>}
            </div>
            <div className="px-4 sm:px-6 py-4 space-y-4">
                {notice && <p role="status" className="text-sm text-gray-700 dark:text-gray-200">{notice}</p>}
                {error ? (
                    <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>
                ) : !report ? (
                    <div aria-hidden="true" className="h-20 rounded-lg bg-gray-100 dark:bg-gray-800 animate-pulse" />
                ) : empty ? (
                    <p className="text-sm text-gray-500 dark:text-gray-400">{t('finance.packages.empty', 'За период нет продаж и списаний пакетов')}</p>
                ) : (
                    <>
                        {usesOnly ? null : <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                            <div>
                                <dt className="text-xs text-gray-500 dark:text-gray-400">{t('finance.packages.sales', 'Продажи пакетов')}</dt>
                                <dd className="font-semibold">{money(report.sales.total)}</dd>
                                <dd className="text-xs text-gray-500 dark:text-gray-400">{t('finance.packages.salesCount', 'Продано пакетов: {count}').replace('{count}', String(report.sales.count))}</dd>
                            </div>
                            <div>
                                <dt className="text-xs text-gray-500 dark:text-gray-400">{payment('cash')} / {t('finance.cash.nonCash', 'Безналичные')}</dt>
                                <dd className="font-semibold">{money(report.sales.cash)} / {money(report.sales.card + report.sales.transfer)}</dd>
                            </div>
                            <div>
                                <dt className="text-xs text-gray-500 dark:text-gray-400">{t('finance.packages.advance', 'Аванс по пакетам (остаток)')}</dt>
                                <dd className="font-bold text-indigo-700 dark:text-indigo-300">{money(report.advanceRemaining)}</dd>
                                <dd className="text-xs text-gray-500 dark:text-gray-400">{t('finance.packages.advanceHint', '').replace('{count}', String(report.advancePackages))}</dd>
                            </div>
                            {(report.refunds?.count ?? 0) > 0 && (
                                <div data-testid="finance-packages-refunds">
                                    <dt className="text-xs text-gray-500 dark:text-gray-400">{t('finance.packages.refunds', 'Возвраты по отменённым пакетам')}</dt>
                                    <dd className="font-semibold">{money(report.refunds?.total ?? 0)}</dd>
                                    <dd className="text-xs text-gray-500 dark:text-gray-400">{t('finance.packages.refundsHint', 'Возвращено клиентам: {count}. Наличными: {cash}.').replace('{count}', String(report.refunds?.count ?? 0)).replace('{cash}', money(report.refunds?.cash ?? 0))}</dd>
                                </div>
                            )}
                            {report.expiredUnused !== 0 && (
                                <div>
                                    <dt className="text-xs text-gray-500 dark:text-gray-400">{t('finance.packages.expired', 'Не использовано, срок истёк')}</dt>
                                    <dd className="font-semibold">{money(report.expiredUnused)}</dd>
                                </div>
                            )}
                        </dl>}
                        {!usesOnly && report.salesList.length > 0 && (
                            <div>
                                <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-1">{t('finance.packages.salesList', 'Продажи за период')}</h3>
                                <ul className="divide-y divide-gray-100 dark:divide-gray-800 text-sm">
                                    {report.salesList.map((sale) => (
                                        <li key={sale.id} className="py-2 flex flex-wrap justify-between gap-2">
                                            <span className="text-gray-900 dark:text-gray-100">{when(sale.soldAt)} · {sale.clientName ?? '—'} · {sale.planName ?? '—'}</span>
                                            <span className="text-gray-700 dark:text-gray-200">{money(sale.salePrice)} · {payment(sale.paymentMethod)}</span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}
                        {!usesOnly && (report.refundsList?.length ?? 0) > 0 && (
                            <div>
                                <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-1">{t('finance.packages.refundsList', 'Отменённые продажи за период')}</h3>
                                <ul className="divide-y divide-gray-100 dark:divide-gray-800 text-sm">
                                    {report.refundsList?.map((refund) => (
                                        <li key={refund.id} className="py-2 flex flex-wrap justify-between gap-2">
                                            <span className="text-gray-900 dark:text-gray-100">{when(refund.cancelledAt)} · {refund.clientName ?? '—'} · {refund.planName ?? '—'}{refund.reason ? ` · ${refund.reason}` : ''}</span>
                                            <span className="text-gray-700 dark:text-gray-200">{money(refund.refundAmount)}{refund.paymentMethod ? ` · ${payment(refund.paymentMethod)}` : ''}</span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}
                        {report.uses.length > 0 && (
                            <div>
                                {usesOnly ? null : <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-1">{t('finance.packages.uses', 'Списания визитов за период')}</h3>}
                                <ul className="divide-y divide-gray-100 dark:divide-gray-800 text-sm">
                                    {report.uses.map((use) => (
                                        <li key={use.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                                            <span className={use.revertedAt ? 'text-gray-400 line-through dark:text-gray-500' : 'text-gray-900 dark:text-gray-100'}>
                                                {when(use.usedAt)} · {use.clientName ?? '—'} · {use.planName ?? '—'}
                                                {' · '}{use.prepaid ? t('finance.packages.prepaid', 'предоплата') : t('finance.packages.discountCard', 'клубная карта')}
                                                {use.visitAmount != null && <> · {money(use.visitAmount)}</>}
                                            </span>
                                            {use.revertedAt ? (
                                                <span className="text-xs text-gray-500 dark:text-gray-400">
                                                    {t('finance.packages.reverted', 'Отменено: {reason}').replace('{reason}', use.revertReason ?? '')}
                                                    {use.revertedByName ? ` (${use.revertedByName})` : ''}
                                                </span>
                                            ) : use.packageCancelledAt ? (
                                                // The sale was cancelled and refunded with this visit counted: it cannot be undone (PACKAGE_CANCELLED).
                                                <span className="text-xs text-gray-500 dark:text-gray-400" data-testid="package-use-cancelled">
                                                    {t('finance.packages.packageCancelled', 'Пакет отменён — списание не отменяется')}
                                                </span>
                                            ) : (
                                                <Button
                                                    type="button"
                                                    variant="secondary"
                                                    onClick={() => openRevert(use)}
                                                    disabled={busyUse !== null}
                                                    className="min-h-[44px]"
                                                    aria-label={t('finance.packages.revert', 'Отменить списание') + `: ${use.clientName ?? '—'}, ${when(use.usedAt)}`}
                                                >
                                                    {t('finance.packages.revert', 'Отменить списание')}
                                                </Button>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}
                    </>
                )}
            </div>
            <Dialog
                open={reverting !== null}
                onClose={closeRevert}
                dismissible={busyUse === null}
                size="sm"
                title={t('finance.packages.revertTitle', 'Вернуть визит в пакет?')}
                description={reverting ? `${when(reverting.usedAt)} · ${reverting.clientName ?? '—'} · ${reverting.planName ?? '—'}` : undefined}
                footer={
                    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                        <Button type="button" variant="secondary" onClick={closeRevert} disabled={busyUse !== null} className="min-h-[44px]">
                            {t('finance.packages.revertCancel', 'Не возвращать')}
                        </Button>
                        <Button type="button" variant="danger" onClick={() => { void revert(); }} disabled={!reasonValid || busyUse !== null} isLoading={busyUse !== null} className="min-h-[44px]">
                            {t('finance.packages.revertConfirm', 'Вернуть визит')}
                        </Button>
                    </div>
                }
            >
                <div className="space-y-2">
                    <p className="text-sm text-gray-600 dark:text-gray-300">{t('finance.packages.revertMessage', 'Визит снова будет доступен в пакете клиента. Возврат и причина сохранятся в журнале.')}</p>
                    <label htmlFor={reasonId} className="block text-sm font-medium text-gray-900 dark:text-gray-100">{t('finance.packages.revertReason', 'Причина')}</label>
                    <textarea
                        id={reasonId}
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                        required
                        minLength={3}
                        rows={3}
                        disabled={busyUse !== null}
                        aria-invalid={reason.length > 0 && !reasonValid}
                        aria-describedby={`${reasonId}-hint`}
                        className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                    />
                    <p id={`${reasonId}-hint`} className="text-xs text-gray-500 dark:text-gray-400">{t('finance.packages.revertReasonHint', 'Обязательно, не короче 3 символов. Например: списали по ошибке.')}</p>
                    {revertError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{revertError}</p>}
                </div>
            </Dialog>
        </section>
    );
}
