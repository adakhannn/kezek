'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { Period } from './allStaffFinanceStatsTypes';
import { financePeriodRange } from './financePeriodDate';

import { useFinanceOffText, type FinanceOffState } from '@/app/_components/sections/FinanceOffNote';
import { downloadCsvRows } from '@/lib/csvDownload';
import type { CashReport, ShiftLineExportRow } from '@/lib/finance/cashReportService';
import { formatMoney, formatMoneyPlain } from '@/lib/finance/financeFormat';

type Translate = (key: string, fallback?: string) => string;
type ApiAnswer<T> = { ok?: boolean; data?: T; message?: string };

/** The CSV rows of all shift lines of a period: one row per line, money as plain numbers (formatMoneyPlain). */
export function shiftLinesCsvRows(lines: ShiftLineExportRow[], t: Translate): string[][] {
    const tr = (key: string, fallback: string) => t(key, fallback);
    const yes = tr('finance.export.yes', 'да');
    const no = tr('finance.export.no', 'нет');
    const payment: Record<string, string> = {
        cash: tr('finance.payment.cash', 'Наличные'),
        card: tr('finance.payment.card', 'Карта'),
        transfer: tr('finance.payment.transfer', 'Перевод (Mbank, O!Dengi, QR)'),
        package: tr('finance.payment.package', 'Пакет'),
    };
    const closedLabel = tr('finance.staffStats.status.closed', 'Закрыта');
    const openLabel = tr('finance.staffStats.status.open', 'Открыта');
    const preliminaryLabel = tr('finance.preliminary', 'предварительно');
    const header = [
        tr('finance.export.col.date', 'Дата'), tr('finance.export.col.branch', 'Филиал'), tr('finance.export.col.staff', 'Мастер'),
        tr('finance.export.col.status', 'Смена'), tr('finance.export.col.client', 'Клиент'), tr('finance.export.col.service', 'Услуга'),
        tr('finance.export.col.turnover', 'Выручка'), tr('finance.export.col.discount', 'Скидка'),
        tr('finance.export.col.consumables', 'Расходники'), tr('finance.export.col.tip', 'Чаевые'),
        tr('finance.export.col.payment', 'Способ оплаты'), tr('finance.export.col.percent', '% мастера'),
        tr('finance.export.col.autoClosed', 'Закрыта автоматически'), t('certificates.report.csv'),
    ];
    const rows = lines.map((line) => [
        line.shiftDate, line.branchName, line.staffName,
        line.shiftStatus === 'closed' ? closedLabel : `${openLabel} (${preliminaryLabel})`,
        line.clientName ?? '', line.serviceName ?? '',
        formatMoneyPlain(line.serviceAmount), formatMoneyPlain(line.discountAmount),
        formatMoneyPlain(line.consumablesAmount), formatMoneyPlain(line.tipAmount),
        payment[line.paymentMethod] ?? line.paymentMethod,
        line.percentMaster == null ? '' : String(line.percentMaster),
        line.autoClosed ? yes : no, formatMoneyPlain(line.certificateAmount ?? 0),
    ]);
    return [header, ...rows];
}

/** A branch with anything to show for the day: shift lines, cash payouts or corrections, or package sales. */
function branchHasMoney(branch: CashReport['branches'][number]): boolean {
    return branch.linesCount > 0 || branch.cashPayouts !== 0 || (branch.cashCorrections ?? 0) !== 0 || (branch.packageSales ?? 0) > 0
        // A branch whose only movement of the day is a package refund is still shown (as in the app).
        || (branch.packageRefunds ?? 0) > 0 || (branch.certificateSales ?? 0) > 0 || (branch.certificateRefunds ?? 0) > 0;
}

export function FinanceCashReportSection({
    period, date, branchId, locale, t, financeOff,
}: {
    period: Period;
    /** The business-local day anchor of the page (YYYY-MM-DD); '' until the server answered. */
    date: string;
    branchId: string | 'all';
    locale: string;
    t: Translate;
    /** The days of the period without amounts: named in the file too. */
    financeOff?: FinanceOffState;
}) {
    const financeOffText = useFinanceOffText();
    const [report, setReport] = useState<CashReport | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [exportError, setExportError] = useState<string | null>(null);
    const [exporting, setExporting] = useState(false);
    const sequence = useRef(0);
    const money = (value: number) => formatMoney(value, locale, (key, fallback) => t(key, fallback));

    const load = useCallback(async () => {
        if (period !== 'day' || !date) return;
        const requestId = ++sequence.current;
        setError(null);
        const params = new URLSearchParams({ date: date.slice(0, 10) });
        if (branchId !== 'all') params.set('branchId', branchId);
        try {
            const response = await fetch(`/api/dashboard/finance/cash-report?${params.toString()}`, { cache: 'no-store' });
            const json = (await response.json()) as ApiAnswer<CashReport>;
            if (requestId !== sequence.current) return;
            if (!response.ok || !json.ok || !json.data) throw new Error(json.message || t('finance.cash.failed', 'Не удалось загрузить кассу за день'));
            setReport(json.data);
        } catch (value) {
            if (requestId !== sequence.current) return;
            setReport(null);
            setError(value instanceof Error ? value.message : t('finance.cash.failed', 'Не удалось загрузить кассу за день'));
        }
    }, [period, date, branchId, t]);

    useEffect(() => { void load(); }, [load]);

    const handleExport = async () => {
        if (!date) return;
        setExporting(true);
        setExportError(null);
        try {
            const { dateFrom, dateTo } = financePeriodRange(period, date);
            const params = new URLSearchParams({ dateFrom, dateTo });
            if (branchId !== 'all') params.set('branchId', branchId);
            const response = await fetch(`/api/dashboard/finance/lines?${params.toString()}`, { cache: 'no-store' });
            const json = (await response.json()) as ApiAnswer<{ lines: ShiftLineExportRow[] }>;
            if (!response.ok || !json.ok || !json.data) throw new Error(json.message || t('finance.export.failed', 'Не удалось выгрузить строки'));
            downloadCsvRows(`shift_lines_${dateFrom}_${dateTo}.csv`, [
                ...shiftLinesCsvRows(json.data.lines, t),
                // The file outlives the screen: a period without finance is named in it as well.
                ...(financeOff?.off ? financeOffText(financeOff.off) : financeOff?.failed ? [t('sections.financeOff.unknown')] : []).map((line) => [line]),
            ]);
        } catch (value) {
            setExportError(value instanceof Error ? value.message : t('finance.export.failed', 'Не удалось выгрузить строки'));
        } finally {
            setExporting(false);
        }
    };

    return (
        <section className="bg-[var(--surface-card)] rounded-xl shadow-sm border border-[var(--border-subtle)] overflow-hidden">
            <div className="px-4 sm:px-6 py-3 sm:py-4 border-b border-[var(--border-subtle)] flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h2 className="text-base sm:text-lg font-semibold text-[var(--text-primary)]">{t('finance.cash.title', 'Касса за день')}</h2>
                    <p className="text-xs text-[var(--text-muted)]">{t('finance.cash.description', 'По филиалам: как заплатили клиенты и сколько наличных должно быть в кассе.')}</p>
                </div>
                <button
                    type="button"
                    onClick={() => { void handleExport(); }}
                    disabled={exporting || !date}
                    className="px-4 py-2 rounded-lg border border-[var(--border-default)] text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] disabled:opacity-50 sm:whitespace-nowrap"
                >
                    {t('finance.export.button', 'Выгрузить строки смен (CSV)')}
                </button>
            </div>
            {exportError && <p role="alert" className="px-4 sm:px-6 pt-3 text-sm text-[var(--status-danger-text)]">{exportError}</p>}
            <div className="px-4 sm:px-6 py-4">
                {period !== 'day' ? (
                    <p className="text-sm text-[var(--text-muted)]">{t('finance.cash.dayOnly', 'Касса считается за один день: выберите период «День».')}</p>
                ) : error ? (
                    <p role="alert" className="text-sm text-[var(--status-danger-text)]">{error}</p>
                ) : !report ? (
                    <div aria-hidden="true" className="h-20 rounded-lg bg-[var(--surface-raised)] animate-pulse" />
                ) : report.branches.every((branch) => !branchHasMoney(branch)) && !report.unassignedPackageSales?.count ? (
                    <p className="text-sm text-[var(--text-muted)]">{t('finance.cash.empty', 'За этот день нет строк смен')}</p>
                ) : (
                    <div className="space-y-4">
                        {report.branches.filter(branchHasMoney).map((branch) => (
                            <div key={branch.branchId ?? 'no-branch'} className="rounded-lg border border-[var(--border-subtle)] p-3">
                                <div className="flex items-center justify-between gap-2 mb-2">
                                    <div className="text-sm font-semibold text-[var(--text-primary)]">{branch.branchName ?? t('finance.cash.noBranch', 'Без филиала')}</div>
                                    {branch.openShifts > 0 && (
                                        <span className="text-xs text-[var(--status-warning-text)]">
                                            {t('finance.shifts.openCount', 'Открытые: {count}').replace('{count}', String(branch.openShifts))} ({t('finance.preliminary', 'предварительно')})
                                        </span>
                                    )}
                                </div>
                                {/* How clients paid, then the cash the register should hold, as in the app; zero package and payout lines are left out. */}
                                <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-sm">
                                    <div><dt className="text-xs text-[var(--text-muted)]">{t('finance.payment.cash', 'Наличные')}</dt><dd className="font-semibold">{money(branch.cash)}</dd></div>
                                    <div><dt className="text-xs text-[var(--text-muted)]">{t('finance.cash.nonCash', 'Безналичные')}</dt><dd className="font-semibold">{money(branch.nonCash)}</dd></div>
                                    {(branch.packageAmount !== 0 || branch.packageVisits > 0) && (
                                        <div><dt className="text-xs text-[var(--text-muted)]">{t('finance.cash.packages', 'Пакеты')}</dt><dd className="font-semibold">{money(branch.packageAmount)}</dd></div>
                                    )}
                                    {(branch.packageSales ?? 0) !== 0 && (
                                        <div><dt className="text-xs text-[var(--text-muted)]">{t('finance.cash.packageSales', 'Продажи пакетов')}</dt><dd className="font-semibold">{money(branch.packageSales ?? 0)}</dd></div>
                                    )}
                                    {(branch.packageRefunds ?? 0) !== 0 && (
                                        <div data-testid="cash-package-refunds"><dt className="text-xs text-[var(--text-muted)]">{t('finance.cash.packageRefunds', 'Возвраты за пакеты')}</dt><dd className="font-semibold">{money(branch.packageRefunds ?? 0)}</dd><dd className="text-xs text-[var(--text-muted)]">{t('finance.cash.packageRefundsHint', 'Наличными: {cash} — вычтено из ожидаемой суммы в кассе').replace('{cash}', money(branch.packageRefundsCash ?? 0))}</dd></div>
                                    )}
                                    {([['line', branch.certificateAmount], ['sales', branch.certificateSales], ['refunds', branch.certificateRefunds]] as const).map(([name, amount]) => (amount ?? 0) !== 0 ? (
                                        <div key={name} data-testid={`cash-certificate-${name}`}><dt className="text-xs text-[var(--text-muted)]">{t(`certificates.report.cash.${name}`)}</dt><dd className="font-semibold">{money(amount ?? 0)}</dd></div>
                                    ) : null)}
                                    {branch.cashPayouts !== 0 && (
                                        <div><dt className="text-xs text-[var(--text-muted)]">{t('finance.cash.payouts', 'Выплачено мастерам наличными')}</dt><dd className="font-semibold">{money(branch.cashPayouts)}</dd></div>
                                    )}
                                    <div><dt className="text-xs text-[var(--text-muted)]">{t('finance.cash.expected', 'Ожидается в кассе')}</dt><dd className={`font-bold ${branch.expectedCash < 0 ? 'text-[var(--status-warning-text)]' : 'text-[var(--status-success-text)]'}`}>{money(branch.expectedCash)}</dd></div>
                                </dl>
                                {/* Cash tips went to the master; card and transfer tips are inside «Безналичные» and accrued to the master. */}
                                {(branch.tipsCash ?? branch.tips) > 0 && (
                                    <p className="mt-2 text-xs text-[var(--text-muted)]">{t('finance.cash.tipsLine', 'Наличные чаевые мастерам: {amount} — отданы мастеру, в кассу не входят').replace('{amount}', money(branch.tipsCash ?? branch.tips))}</p>
                                )}
                                {(branch.tipsNonCash ?? 0) > 0 && (
                                    <p className="mt-1 text-xs text-[var(--text-muted)]">{t('finance.cash.tipsNonCashLine', 'Чаевые картой и переводом: {amount} — входят в безналичные, начисляются мастеру').replace('{amount}', money(branch.tipsNonCash ?? 0))}</p>
                                )}
                                {(branch.cashCorrections ?? 0) !== 0 && (
                                    <p className="mt-1 text-xs text-[var(--text-muted)]">{t('finance.cash.correctionsNote', 'Корректировки наличными: {amount} — в «Ожидается в кассе» не входят').replace('{amount}', money(branch.cashCorrections ?? 0))}</p>
                                )}
                            </div>
                        ))}
                        {/* Older answers without the «Без филиала» entry list unassigned package sales here. */}
                        {report.unassignedPackageSales && report.unassignedPackageSales.count > 0 && !report.branches.some((branch) => branch.branchId === null) && (
                            <p className="text-sm text-[var(--text-secondary)]">
                                {t('finance.cash.unassignedPackageSales', 'Продажи пакетов без филиала: {amount}, из них наличными {cash}')
                                    .replace('{amount}', money(report.unassignedPackageSales.total))
                                    .replace('{cash}', money(report.unassignedPackageSales.cash))}
                            </p>
                        )}
                    </div>
                )}
            </div>
        </section>
    );
}
