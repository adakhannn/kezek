'use client';

import { useCallback, useEffect, useId, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ClientCardLauncher } from '@/app/dashboard/clients/ClientCardLauncher';
import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { formatMoney } from '@/lib/finance/financeFormat';
import { formatLocalizedDate } from '@/lib/kyDateFormat';
import { bizHeaders } from '@/lib/requestedBusinessHeader';
import type { SoldPackageListItem } from '@/lib/visitPackagesService';

export type SoldPackage = SoldPackageListItem;

type BranchOption = { id: string; name: string };

type StatusFilter = 'all' | 'active' | 'expired' | 'used_up' | 'cancelled';

const STATUS_KEYS = {
    active: 'ops.packages.sold.state.active',
    expired: 'ops.packages.sold.state.expired',
    used_up: 'ops.packages.sold.state.usedUp',
    cancelled: 'ops.packages.sold.state.cancelled',
} as const;

const STATUS_STYLE = {
    active: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
    expired: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
    used_up: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
    cancelled: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
} as const;

function newRequestId(): string {
    return typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16));
}

export default function SoldPackagesListClient() {
    const { t, locale } = useLanguage();
    const bizId = useDashboardBizId();
    const reasonId = useId();
    const [packages, setPackages] = useState<SoldPackage[]>([]);
    const [branches, setBranches] = useState<BranchOption[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
    const [branchId, setBranchId] = useState<string>('');
    const [notice, setNotice] = useState<string | null>(null);
    // Cancel / refund (D2): the refund comes from the server; the dialog sends what it showed.
    const [cancelling, setCancelling] = useState<SoldPackage | null>(null);
    const [reason, setReason] = useState('');
    const [requestId, setRequestId] = useState('');
    const [expectedRefund, setExpectedRefund] = useState<number | null>(null);
    const [cancelError, setCancelError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const money = (value: number | null | undefined) => formatMoney(value ?? 0, locale, t);
    const method = (value: string | null) => (value ? t(`ops.packages.method.${value}`, value) : '—');

    const fetchBranches = useCallback(async () => {
        try {
            const res = await fetch('/api/dashboard/branches/list', { cache: 'no-store' });
            const json = await res.json();
            if (json?.ok && Array.isArray(json.data)) {
                setBranches(json.data);
            }
        } catch {
            setBranches([]);
        }
    }, []);

    const fetchPackages = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const params = new URLSearchParams();
            // N1: «Истёкшие» lists expired packages only (status=expired keeps its older meaning "not active" for the app).
            if (statusFilter !== 'all') params.set('status', statusFilter === 'expired' ? 'expired_only' : statusFilter);
            if (branchId) params.set('branchId', branchId);
            const res = await fetch(`/api/dashboard/visit-packages?${params.toString()}`, {
                cache: 'no-store',
            });
            const json = await res.json();
            if (!json?.ok || !Array.isArray(json?.data?.packages)) {
                setError(t('dashboard.visitPackages.loadError', 'Не удалось загрузить список'));
                setPackages([]);
                return;
            }
            setPackages(json.data.packages);
        } catch {
            setError(t('dashboard.visitPackages.loadError', 'Не удалось загрузить список'));
            setPackages([]);
        } finally {
            setLoading(false);
        }
    }, [statusFilter, branchId, t]);

    useEffect(() => {
        fetchBranches();
    }, [fetchBranches]);

    useEffect(() => {
        fetchPackages();
    }, [fetchPackages]);

    const formatDate = (dateStr: string) => {
        try {
            const d = new Date(dateStr.length === 10 ? `${dateStr}T12:00:00` : dateStr);
            return formatLocalizedDate(d, locale, {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
            }, 'en-GB');
        } catch {
            return dateStr;
        }
    };

    const planName = (pkg: SoldPackage) =>
        (locale === 'ky' ? pkg.plan_name_ky : locale === 'en' ? pkg.plan_name_en : null) || pkg.plan_name_ru || '—';
    const clientLabel = (pkg: SoldPackage) =>
        pkg.client_name ?? (pkg.client_id ? t('ops.packages.sold.clientNoName', 'Клиент без имени') : t('ops.packages.sold.clientDeleted', 'Клиент удалён'));
    const kindLabel = (pkg: SoldPackage) => {
        if (pkg.kind === 'prepaid') return t('ops.packages.kindPrepaid', 'Предоплата');
        if (pkg.discount_type === 'fixed_price') {
            return t('ops.packages.benefitVisitPrice', 'Клубная карта · цена за визит {price}').replace('{price}', money(pkg.discount_value));
        }
        return t('ops.packages.benefitPercent', 'Клубная карта · {value}%').replace('{value}', String(pkg.discount_value ?? 0));
    };

    const openCancel = (pkg: SoldPackage) => {
        setCancelling(pkg);
        setReason('');
        setRequestId(newRequestId());
        setExpectedRefund(pkg.refund_preview ?? 0);
        setCancelError(null);
    };
    const closeCancel = () => {
        if (busy) return;
        setCancelling(null);
    };
    const reasonValid = reason.trim().length >= 3;

    const cancel = async () => {
        if (!cancelling || !reasonValid) return;
        setBusy(true);
        setCancelError(null);
        try {
            const res = await fetch(`/api/dashboard/visit-packages/${cancelling.id}/cancel`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...bizHeaders(bizId) },
                body: JSON.stringify({ reason: reason.trim(), request_id: requestId, expected_refund: expectedRefund ?? 0 }),
            });
            const json = await res.json().catch(() => null);
            if (res.ok && json?.ok) {
                const refund = Number(json.data?.refund_amount ?? 0);
                setNotice(refund > 0
                    ? t('ops.packages.cancel.doneRefund', 'Пакет отменён, вернуть клиенту {amount}').replace('{amount}', money(refund))
                    : t('ops.packages.cancel.done', 'Пакет отменён'));
                setCancelling(null);
                await fetchPackages();
                return;
            }
            const code = json?.details?.code;
            if (code === 'PACKAGE_REFUND_CHANGED' && typeof json?.details?.refund === 'number') {
                // The refund moved (a visit was taken meanwhile): show the new amount and ask again with a new key.
                setExpectedRefund(json.details.refund);
                setRequestId(newRequestId());
                setCancelError(t('ops.packages.cancel.refundChanged', 'Сумма возврата изменилась: {amount}. Проверьте и подтвердите ещё раз.').replace('{amount}', money(json.details.refund)));
                return;
            }
            setRequestId(newRequestId());
            setCancelError(json?.message || t('ops.packages.cancel.failed', 'Не удалось отменить продажу пакета'));
        } catch {
            setCancelError(t('ops.packages.cancel.failed', 'Не удалось отменить продажу пакета'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="space-y-4">
            <div className="bg-white dark:bg-gray-900 rounded-xl sm:rounded-2xl p-4 sm:p-6 shadow-lg border border-gray-200 dark:border-gray-800">
                <h2 className="text-xl font-bold text-gray-900 dark:text-gray-100 mb-1">
                    {t('dashboard.visitPackages.sold.title', 'Проданные пакеты')}
                </h2>
                <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">
                    {t('dashboard.visitPackages.sold.subtitle', 'Список проданных пакетов по бизнесу с остатком визитов и датой окончания')}
                </p>

                <div className="flex flex-wrap items-center gap-3 mb-4">
                    <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        {t('dashboard.visitPackages.sold.filterStatus', 'Статус')}:
                    </span>
                    {(['active', 'expired', 'used_up', 'cancelled', 'all'] as const).map((s) => (
                        <button
                            key={s}
                            type="button"
                            onClick={() => setStatusFilter(s)}
                            aria-pressed={statusFilter === s}
                            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                                statusFilter === s
                                    ? 'bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-400'
                                    : 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                            }`}
                        >
                            {s === 'active'
                                ? t('dashboard.visitPackages.sold.statusActive', 'Активные')
                                : s === 'expired'
                                  ? t('dashboard.visitPackages.sold.statusExpired', 'Истёкшие')
                                  : s === 'used_up'
                                    ? t('ops.packages.sold.statusUsedUp', 'Использованные')
                                    : s === 'cancelled'
                                      ? t('ops.packages.sold.statusCancelled', 'Отменённые')
                                      : t('dashboard.visitPackages.sold.statusAll', 'Все')}
                        </button>
                    ))}
                    <span className="text-sm font-medium text-gray-700 dark:text-gray-300 ml-2">
                        {t('dashboard.visitPackages.sold.filterBranch', 'Филиал')}:
                    </span>
                    <select
                        value={branchId}
                        onChange={(e) => setBranchId(e.target.value)}
                        className="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 text-sm px-3 py-1.5"
                    >
                        <option value="">{t('dashboard.visitPackages.sold.branchAll', 'Все')}</option>
                        {branches.map((b) => (
                            <option key={b.id} value={b.id}>
                                {b.name}
                            </option>
                        ))}
                    </select>
                </div>
                {notice && <p role="status" className="text-sm text-gray-700 dark:text-gray-200">{notice}</p>}
            </div>

            <div className="bg-white dark:bg-gray-900 rounded-xl sm:rounded-2xl p-3 sm:p-4 shadow-lg border border-gray-200 dark:border-gray-800 overflow-x-auto">
                {loading && (
                    <div className="py-8 text-center text-gray-500 dark:text-gray-400">
                        {t('dashboard.integrations.loading', 'Загрузка...')}
                    </div>
                )}
                {error && (
                    <div className="py-6 text-center text-red-600 dark:text-red-400" role="alert">
                        {error}
                    </div>
                )}
                {!loading && !error && packages.length === 0 && (
                    <p className="py-8 text-center text-gray-500 dark:text-gray-400">
                        {t('dashboard.visitPackages.sold.empty', 'Нет проданных пакетов по выбранным фильтрам')}
                    </p>
                )}
                {!loading && !error && packages.length > 0 && (
                    <table data-testid="sold-packages-table" className="stack-table w-full text-left text-sm">
                        <thead>
                            <tr className="border-b border-gray-200 dark:border-gray-700">
                                <th className="py-3 px-2 font-medium text-gray-700 dark:text-gray-300">
                                    {t('dashboard.visitPackages.sold.colClient', 'Клиент')}
                                </th>
                                <th className="py-3 px-2 font-medium text-gray-700 dark:text-gray-300">
                                    {t('dashboard.visitPackages.sold.colPlan', 'Пакет')}
                                </th>
                                <th className="py-3 px-2 font-medium text-gray-700 dark:text-gray-300">
                                    {t('dashboard.visitPackages.sold.colRemaining', 'Осталось визитов')}
                                </th>
                                <th className="py-3 px-2 font-medium text-gray-700 dark:text-gray-300">
                                    {t('dashboard.visitPackages.sold.colValidUntil', 'Действует до')}
                                </th>
                                <th className="py-3 px-2 font-medium text-gray-700 dark:text-gray-300">
                                    {t('dashboard.visitPackages.sold.colPurchased', 'Куплен')}
                                </th>
                                <th className="py-3 px-2 font-medium text-gray-700 dark:text-gray-300">
                                    {t('dashboard.visitPackages.sold.filterStatus', 'Статус')}
                                </th>
                                <th className="py-3 px-2" />
                            </tr>
                        </thead>
                        <tbody>
                            {packages.map((pkg) => (
                                <tr
                                    key={pkg.id}
                                    data-testid="sold-package-row"
                                    data-plan-name={pkg.plan_name_ru ?? ''}
                                    data-remaining={String(pkg.remaining_visits)}
                                    data-status={pkg.status}
                                    className="border-b border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/50 align-top"
                                >
                                    <td className="py-3 px-2 text-gray-900 dark:text-gray-100 font-medium">
                                        {clientLabel(pkg)}
                                        {/* A package is sold to an account; a deleted account has no card. */}
                                        {pkg.client_id ? (
                                            <ClientCardLauncher className="mt-1 block" clientId={pkg.client_id} clientName={pkg.client_name} />
                                        ) : null}
                                    </td>
                                    <td data-full className="py-3 px-2 text-gray-700 dark:text-gray-300">
                                        <div>{planName(pkg)}</div>
                                        <div className="text-xs text-gray-500 dark:text-gray-400">{kindLabel(pkg)}</div>
                                        <div className="text-xs text-gray-500 dark:text-gray-400">
                                            {pkg.sale_price != null
                                                ? [t('ops.packages.sold.price', 'Цена: {price}').replace('{price}', money(pkg.sale_price)), t('ops.packages.sold.method', 'Оплата: {method}').replace('{method}', method(pkg.payment_method))].join(' · ')
                                                : t('ops.packages.sold.free', 'бесплатно')}
                                        </div>
                                        {(pkg.branch_name || pkg.sold_by_name) && (
                                            <div className="text-xs text-gray-500 dark:text-gray-400">
                                                {[
                                                    pkg.branch_name ? [t('ops.packages.sold.branch', 'Филиал'), pkg.branch_name].join(': ') : null,
                                                    pkg.sold_by_name ? [t('ops.packages.sold.seller', 'Продал'), pkg.sold_by_name].join(': ') : null,
                                                ].filter(Boolean).join(' · ')}
                                            </div>
                                        )}
                                        {pkg.status === 'cancelled' && (
                                            <div className="text-xs text-red-700 dark:text-red-300">
                                                {t('ops.packages.sold.cancelledLine', 'Отменён: {reason}, возврат {amount}')
                                                    .replace('{reason}', pkg.cancel_reason ?? '—')
                                                    .replace('{amount}', money(pkg.refund_amount))}
                                                {pkg.cancelled_by_name ? ` (${pkg.cancelled_by_name})` : ''}
                                            </div>
                                        )}
                                    </td>
                                    <td data-label={t('dashboard.visitPackages.sold.colRemaining', 'Осталось визитов')} className="py-3 px-2 text-gray-700 dark:text-gray-300">
                                        {pkg.remaining_visits}
                                        {(pkg.visits_total ?? pkg.plan_visit_count) != null && ` / ${pkg.visits_total ?? pkg.plan_visit_count}`}
                                    </td>
                                    <td data-label={t('dashboard.visitPackages.sold.colValidUntil', 'Действует до')} className="py-3 px-2 text-gray-700 dark:text-gray-300">
                                        {formatDate(pkg.valid_until)}
                                    </td>
                                    <td data-label={t('dashboard.visitPackages.sold.colPurchased', 'Куплен')} className="py-3 px-2 text-gray-600 dark:text-gray-400">
                                        {formatDate(pkg.purchased_at)}
                                    </td>
                                    <td className="py-3 px-2">
                                        <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[pkg.status]}`}>
                                            {t(STATUS_KEYS[pkg.status], pkg.status)}
                                        </span>
                                    </td>
                                    <td data-full className="py-3 px-2 text-right">
                                        {pkg.status !== 'cancelled' && (
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                onClick={() => openCancel(pkg)}
                                                className="min-h-[44px]"
                                                aria-label={[t('ops.packages.cancel.button', 'Отменить пакет'), [clientLabel(pkg), planName(pkg)].join(', ')].join(': ')}
                                            >
                                                {t('ops.packages.cancel.button', 'Отменить пакет')}
                                            </Button>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>

            <Dialog
                open={cancelling !== null}
                onClose={closeCancel}
                dismissible={!busy}
                size="sm"
                title={t('ops.packages.cancel.title', 'Отменить проданный пакет?')}
                description={cancelling ? `${clientLabel(cancelling)} · ${planName(cancelling)}` : undefined}
                footer={
                    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                        <Button type="button" variant="secondary" onClick={closeCancel} disabled={busy} className="min-h-[44px]">
                            {t('ops.packages.cancel.keep', 'Не отменять')}
                        </Button>
                        <Button type="button" variant="danger" onClick={() => { void cancel(); }} disabled={!reasonValid || busy} isLoading={busy} className="min-h-[44px]">
                            {t('ops.packages.cancel.confirm', 'Отменить пакет')}
                        </Button>
                    </div>
                }
            >
                <div className="space-y-2">
                    <p className="text-sm font-semibold text-gray-900 dark:text-gray-100" data-testid="cancel-refund">
                        {expectedRefund && expectedRefund > 0
                            ? t('ops.packages.cancel.refund', 'Вернуть клиенту: {amount}, {method}')
                                .replace('{amount}', money(expectedRefund))
                                .replace('{method}', method(cancelling?.payment_method ?? 'cash'))
                            : cancelling?.status === 'expired' && cancelling.sale_price != null
                              // N8: the unused visits of an expired package are forfeited.
                              ? t('ops.packages.cancel.expiredRefund', 'Возврат: {amount} — срок пакета истёк, неиспользованные визиты не возвращаются')
                                  .replace('{amount}', money(0))
                              : t('ops.packages.cancel.noRefund', 'Возврата нет: пакет продан без оплаты или уже использован')}
                    </p>
                    <p className="text-sm text-gray-600 dark:text-gray-300">
                        {t('ops.packages.cancel.hint', 'Сумму считает система. Пакет перестанет действовать, списанные визиты останутся как есть.')}
                    </p>
                    <label htmlFor={reasonId} className="block text-sm font-medium text-gray-900 dark:text-gray-100">
                        {t('ops.packages.cancel.reason', 'Причина отмены')}
                    </label>
                    <textarea
                        id={reasonId}
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                        required
                        minLength={3}
                        maxLength={500}
                        rows={3}
                        disabled={busy}
                        aria-invalid={reason.length > 0 && !reasonValid}
                        aria-describedby={`${reasonId}-hint`}
                        className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                    />
                    <p id={`${reasonId}-hint`} className="text-xs text-gray-500 dark:text-gray-400">
                        {t('ops.packages.cancel.reasonPrompt', 'Укажите причину отмены — не короче 3 символов.')}
                    </p>
                    {cancelError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{cancelError}</p>}
                </div>
            </Dialog>
        </div>
    );
}
