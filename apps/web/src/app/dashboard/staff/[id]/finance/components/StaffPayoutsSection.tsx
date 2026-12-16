'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import { financePeriodRange } from '@/app/dashboard/finance/components/financePeriodDate';
import { Button } from '@/components/ui/Button';
import { formatMoney } from '@/lib/finance/financeFormat';
import type { PayoutKind, PayoutMethod, StaffPayoutsReport } from '@/lib/finance/payoutsService';
import type { StaffFinanceStatsPeriod } from '@/lib/finance/types';
import { formatLocalizedDate } from '@/lib/kyDateFormat';

type Translate = (key: string, fallback: string) => string;
type ApiAnswer<T> = { ok?: boolean; data?: T; message?: string };

const KINDS: PayoutKind[] = ['payout', 'advance', 'correction'];
const METHODS: PayoutMethod[] = ['cash', 'card', 'transfer'];
const field = 'w-full rounded-md border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 py-2 text-sm text-gray-900 dark:text-gray-100';

/** A fresh Idempotency-Key per payout attempt: a double click or a retried request records it once. */
function newRequestId(): string {
    return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : '';
}

/**
 * «Выплаты» of one master on the owner's master finance page: the period totals, the records of the
 * period and the form to record a payout, an advance or a correction (append-only, 20261218090000).
 */
export function StaffPayoutsSection({ staffId, period, date, locale, t, readOnly = false }: {
    staffId: string;
    period: StaffFinanceStatsPeriod;
    /** The business-local day anchor of the page; '' until the server answered. */
    date: string;
    locale: string;
    t: Translate;
    /** «Финансы» are off: the records can be read, nothing is added. */
    readOnly?: boolean;
}) {
    // «Записать выплату» of «Настройки → Разделы»: the form opens with what is owed; the owner still saves it himself.
    const owed = Number(useSearchParams()?.get('payout'));
    const prefilled = !readOnly && Number.isFinite(owed) && owed > 0 ? String(owed) : '';
    const [report, setReport] = useState<StaffPayoutsReport | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [formOpen, setFormOpen] = useState(prefilled !== '');
    const [kind, setKind] = useState<PayoutKind>('payout');
    const [amount, setAmount] = useState(prefilled);
    const [method, setMethod] = useState<PayoutMethod>('cash');
    const [reason, setReason] = useState('');
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const requestId = useRef(newRequestId());
    const sequence = useRef(0);
    const money = (value: number) => formatMoney(value, locale, t);

    const load = useCallback(async () => {
        if (!date) return;
        const current = ++sequence.current;
        setError(null);
        const { dateFrom, dateTo } = financePeriodRange(period, date);
        try {
            const response = await fetch(`/api/dashboard/staff/${staffId}/payouts?${new URLSearchParams({ dateFrom, dateTo }).toString()}`, { cache: 'no-store' });
            const json = (await response.json()) as ApiAnswer<StaffPayoutsReport>;
            if (current !== sequence.current) return;
            if (!response.ok || !json.ok || !json.data) throw new Error(json.message || t('finance.payouts.failed', 'Не удалось загрузить выплаты'));
            setReport(json.data);
        } catch (value) {
            if (current !== sequence.current) return;
            setReport(null);
            setError(value instanceof Error ? value.message : t('finance.payouts.failed', 'Не удалось загрузить выплаты'));
        }
    }, [staffId, period, date, t]);

    useEffect(() => { void load(); }, [load]);

    const submit = async (event: React.FormEvent) => {
        event.preventDefault();
        setFormError(null);
        setNotice(null);
        const value = Number(amount.replace(',', '.').replace(/\s/g, ''));
        if (!Number.isFinite(value) || value === 0 || (kind !== 'correction' && value < 0)) {
            setFormError(t('finance.payouts.amountInvalid', 'Введите сумму: больше нуля, у корректировки — не ноль.'));
            return;
        }
        setSaving(true);
        try {
            const headers: Record<string, string> = { 'Content-Type': 'application/json' };
            if (requestId.current) headers['Idempotency-Key'] = requestId.current;
            const response = await fetch(`/api/dashboard/staff/${staffId}/payouts`, {
                method: 'POST', headers,
                body: JSON.stringify({ kind, amount: value, method, reason: reason.trim() || null }),
            });
            const json = (await response.json()) as ApiAnswer<unknown>;
            if (!response.ok || !json.ok) throw new Error(json.message || t('finance.payouts.failed', 'Не удалось загрузить выплаты'));
            requestId.current = newRequestId();
            setAmount('');
            setReason('');
            setFormOpen(false);
            setNotice(t('finance.payouts.saved', 'Выплата записана'));
            await load();
        } catch (value) {
            setFormError(value instanceof Error ? value.message : t('finance.payouts.failed', 'Не удалось загрузить выплаты'));
        } finally {
            setSaving(false);
        }
    };

    const kindLabel = (value: PayoutKind) => t(`finance.payouts.kind.${value}`, value);
    const methodLabel = (value: PayoutMethod) => t(`finance.payment.${value}`, value);

    return (
        <section data-testid="staff-payouts" className="rounded-xl border border-[var(--border-default)] bg-[var(--surface-card)] p-4 sm:p-5 space-y-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div>
                    <h2 className="text-lg font-semibold text-[var(--text-primary)]">{t('finance.payouts.title', 'Выплаты мастерам')}</h2>
                    <p className="text-xs text-[var(--text-muted)]">{t('finance.payouts.description', '')}</p>
                </div>
                {readOnly ? null : (
                    <Button type="button" size="sm" onClick={() => { setFormOpen((open) => !open); setFormError(null); }}>
                        {t('finance.payouts.record', 'Записать выплату')}
                    </Button>
                )}
            </div>

            {notice && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{notice}</p>}

            {formOpen && !readOnly && (
                <form onSubmit={(event) => { void submit(event); }} className="grid gap-3 sm:grid-cols-2 rounded-lg border border-[var(--border-subtle)] p-3">
                    <label className="text-sm space-y-1">
                        <span className="text-[var(--text-secondary)]">{t('finance.payouts.kind', 'Вид')}</span>
                        <select className={field} value={kind} onChange={(event) => setKind(event.target.value as PayoutKind)}>
                            {KINDS.map((value) => <option key={value} value={value}>{kindLabel(value)}</option>)}
                        </select>
                    </label>
                    <label className="text-sm space-y-1">
                        <span className="text-[var(--text-secondary)]">{t('finance.payouts.amount', 'Сумма, сом')}</span>
                        <input className={field} inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} required />
                    </label>
                    <label className="text-sm space-y-1">
                        <span className="text-[var(--text-secondary)]">{t('finance.payouts.method', 'Способ')}</span>
                        <select className={field} value={method} onChange={(event) => setMethod(event.target.value as PayoutMethod)}>
                            {METHODS.map((value) => <option key={value} value={value}>{methodLabel(value)}</option>)}
                        </select>
                    </label>
                    <label className="text-sm space-y-1">
                        <span className="text-[var(--text-secondary)]">{t('finance.payouts.reason', 'Причина')}</span>
                        <input className={field} value={reason} maxLength={500} required={kind === 'correction'} onChange={(event) => setReason(event.target.value)} />
                    </label>
                    <p className="text-xs text-[var(--text-muted)] sm:col-span-2">{t('finance.payouts.reasonHint', '')} {t('finance.payouts.appendOnly', '')}</p>
                    {formError && <p role="alert" className="text-sm text-red-600 dark:text-red-400 sm:col-span-2">{formError}</p>}
                    <div className="sm:col-span-2">
                        <Button type="submit" size="sm" disabled={saving}>
                            {saving ? t('finance.payouts.saving', 'Записываем…') : t('finance.payouts.save', 'Записать')}
                        </Button>
                    </div>
                </form>
            )}

            {error ? (
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>
            ) : !report ? null : (
                <>
                    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-sm">
                        <div><dt className="text-xs text-[var(--text-muted)]">{t('finance.payouts.accrued', 'Начислено')}</dt><dd className="text-lg font-semibold">{money(report.totals.accrued)}</dd></div>
                        <div><dt className="text-xs text-[var(--text-muted)]">{t('finance.payouts.paid', 'Выплачено')}</dt><dd className="text-lg font-semibold">{money(report.totals.paid)}</dd></div>
                        <div><dt className="text-xs text-[var(--text-muted)]">{t('finance.payouts.toPay', 'К выплате')}</dt><dd className="text-lg font-bold text-emerald-700 dark:text-emerald-300">{money(report.totals.outstanding)}</dd></div>
                    </dl>
                    {report.totals.openShifts > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">{t('finance.payouts.openShifts', '')}</p>}
                    <div>
                        <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-2">{t('finance.payouts.history', 'Записи за период')}</h3>
                        {report.payouts.length === 0 ? (
                            <p className="text-sm text-[var(--text-muted)]">{t('finance.payouts.historyEmpty', 'За период выплат нет')}</p>
                        ) : (
                            <ul className="divide-y divide-[var(--border-subtle)]">
                                {report.payouts.map((payout) => (
                                    <li key={payout.id} className="py-2 flex flex-wrap items-baseline justify-between gap-2 text-sm">
                                        <div>
                                            <span className="font-medium">{kindLabel(payout.kind)}</span>
                                            <span className="text-[var(--text-muted)]"> · {methodLabel(payout.method)} · {formatLocalizedDate(new Date(payout.paidAt), locale, { day: 'numeric', month: 'short' })}</span>
                                            {payout.reason && <div className="text-xs text-[var(--text-muted)]">{payout.reason}</div>}
                                            {payout.createdByName && <div className="text-xs text-[var(--text-muted)]">{t('finance.payouts.by', 'Записал(а): {name}').replace('{name}', payout.createdByName)}</div>}
                                        </div>
                                        <span className={`font-semibold ${payout.amount < 0 ? 'text-red-600 dark:text-red-400' : ''}`}>{money(payout.amount)}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </>
            )}
        </section>
    );
}
