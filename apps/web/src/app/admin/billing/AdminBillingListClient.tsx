'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { AdminDataTable } from '../_components/AdminDataTable';
import { AdminFilterBar } from '../_components/AdminFilterBar';
import { AdminPagination } from '../_components/AdminPagination';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { SubscriptionStatusBadge } from '@/components/billing/BillingStatusBadges';
import { cycleLabel } from '@/components/billing/InvoiceDocument';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import Link from '@/components/ui/IntentLink';
import { PageHeader } from '@/components/ui/PageHeader';
import { Select } from '@/components/ui/Select';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { billingErrorMessage, billingRequest, type BillingApiResult } from '@/lib/billing/billingClient';
import { formatBillingDate, formatBillingDay, formatTyiyn } from '@/lib/billing/billingFormat';
import type { BillingStatus } from '@/lib/billing/billingTypes';
import { planLabel } from '@/lib/billing/planUpgrade';

export type AdminSubscriptionRow = {
    biz_id: string;
    plan_code: string;
    status: BillingStatus;
    billing_cycle: 'month' | 'year' | null;
    trial_ends_at: string | null;
    current_period_end: string | null;
    grace_ends_at: string | null;
    pending_plan_code: string | null;
    cancel_at_period_end: boolean;
    promo_code: string | null;
    updated_at: string;
    businesses: { name: string; slug: string | null; is_approved: boolean | null } | null;
    pending_payments: number;
};

export type AdminPendingPayment = {
    id: string;
    biz_id: string;
    invoice_id: string;
    method: string;
    amount_tyiyn: number;
    paid_on: string;
    bank_reference: string | null;
    payer_name: string | null;
    reported_at: string;
    business_name: string | null;
    has_receipt: boolean;
    billing_invoices: { number: string; plan_code: string; billing_cycle: string; total_tyiyn: number } | null;
};

type ListData = { items: AdminSubscriptionRow[]; total: number; pending_payments: AdminPendingPayment[] };

const PAGE_SIZE = 50;

/** The date that matters for a subscription: trial end, grace end or paid period end. */
function keyDate(row: AdminSubscriptionRow): string | null {
    if (row.status === 'trialing') return row.trial_ends_at;
    if (row.status === 'past_due') return row.grace_ends_at;
    return row.current_period_end;
}

/** Super admin: subscriptions with filters and the payments waiting for a decision. */
export function AdminBillingListClient() {
    const { t, locale } = useLanguage();
    const [status, setStatus] = useState('');
    const [pendingOnly, setPendingOnly] = useState(false);
    const [query, setQuery] = useState('');
    const [appliedQuery, setAppliedQuery] = useState('');
    const [page, setPage] = useState(1);
    const [data, setData] = useState<ListData | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loadedUrl, setLoadedUrl] = useState<string | null>(null);

    const url = useMemo(() => {
        const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String((page - 1) * PAGE_SIZE) });
        if (status) params.set('status', status);
        if (pendingOnly) params.set('pending', '1');
        if (appliedQuery.trim()) params.set('q', appliedQuery.trim());
        return `/admin/api/billing/subscriptions?${params.toString()}`;
    }, [appliedQuery, page, pendingOnly, status]);
    const busy = loadedUrl !== url;

    const apply = useCallback((result: BillingApiResult<ListData>, from: string) => {
        setLoadedUrl(from);
        if (!result.ok) { setError(billingErrorMessage(result, t)); return; }
        setError(null);
        setData(result.data);
    }, [t]);

    useEffect(() => {
        let active = true;
        void billingRequest<ListData>(url).then(result => { if (active) apply(result, url); });
        return () => { active = false; };
    }, [apply, url]);

    const load = () => billingRequest<ListData>(url).then(result => apply(result, url));

    const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

    return (
        <div className="space-y-6">
            <PageHeader
                title={t('adminBilling.list.title', 'Тарифы и оплаты')}
                description={t('adminBilling.list.description', 'Подписки бизнесов, оплаты на проверке и карточки биллинга.')}
                actions={<Link href="/admin/billing/settings" className={buttonStyles({ variant: 'secondary' })}>{t('adminBilling.list.settings', 'Настройки тарифов')}</Link>}
            />

            {data && data.pending_payments.length > 0 ? (
                <Card className="p-5" data-testid="admin-billing-pending">
                    <h2 className="type-section-title text-[var(--text-primary)]">
                        {t('adminBilling.pending.title', 'Ждут подтверждения: {count}').replace('{count}', String(data.pending_payments.length))}
                    </h2>
                    <ul className="mt-3 divide-y divide-[var(--border-subtle)]">
                        {data.pending_payments.map(payment => (
                            <li key={payment.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                                <div className="min-w-0">
                                    <Link href={`/admin/billing/${payment.biz_id}`} className="type-body font-medium text-[var(--accent-primary)] hover:underline">
                                        {payment.business_name ?? payment.biz_id}
                                    </Link>
                                    <p className="type-caption text-[var(--text-muted)]">
                                        {[
                                            payment.billing_invoices?.number ?? '',
                                            formatBillingDay(payment.paid_on, locale),
                                            payment.bank_reference ?? '',
                                            payment.payer_name ?? '',
                                        ].filter(Boolean).join(' · ')}
                                    </p>
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className="type-body text-[var(--text-primary)]">{formatTyiyn(payment.amount_tyiyn, locale, t)}</span>
                                    {payment.has_receipt ? <Badge size="sm" variant="info">{t('adminBilling.pending.receipt', 'Чек')}</Badge> : null}
                                    <span className="type-caption text-[var(--text-muted)]">{formatBillingDate(payment.reported_at, locale, true)}</span>
                                </div>
                            </li>
                        ))}
                    </ul>
                </Card>
            ) : null}

            <AdminFilterBar title={t('adminBilling.filters.title', 'Подписки')}>
                <form
                    className="grid gap-3 sm:grid-cols-[1fr_12rem_auto_auto] sm:items-end"
                    onSubmit={event => { event.preventDefault(); setPage(1); setAppliedQuery(query); }}
                >
                    <Input
                        label={t('adminBilling.filters.search', 'Поиск по названию бизнеса')}
                        value={query}
                        onChange={event => setQuery(event.target.value)}
                        maxLength={100}
                    />
                    <Select label={t('adminBilling.filters.status', 'Статус')} value={status} onChange={event => { setPage(1); setStatus(event.target.value); }}>
                        <option value="">{t('adminBilling.filters.all', 'Все')}</option>
                        <option value="trialing">{t('billing.status.trialing', 'Пробный период')}</option>
                        <option value="active">{t('billing.status.active', 'Оплачен')}</option>
                        <option value="past_due">{t('billing.status.pastDue', 'Ждёт оплаты')}</option>
                        <option value="free">{t('billing.status.free', 'Бесплатный')}</option>
                    </Select>
                    <label className="flex min-h-[40px] items-center gap-2 text-sm text-[var(--text-primary)]">
                        <input type="checkbox" checked={pendingOnly} onChange={event => { setPage(1); setPendingOnly(event.target.checked); }} />
                        {t('adminBilling.filters.pending', 'Ждут подтверждения')}
                    </label>
                    <button type="submit" className={buttonStyles({ variant: 'primary' })}>{t('adminBilling.filters.apply', 'Найти')}</button>
                </form>
            </AdminFilterBar>

            {error ? <LoadFailedNotice message={error} onRetry={() => void load()} /> : null}

            <AdminDataTable
                columns={[
                    { key: 'business', label: t('adminBilling.table.business', 'Бизнес') },
                    { key: 'plan', label: t('adminBilling.table.plan', 'Тариф') },
                    { key: 'status', label: t('adminBilling.table.status', 'Статус') },
                    { key: 'until', label: t('adminBilling.table.until', 'До') },
                    { key: 'pending', label: t('adminBilling.table.pending', 'На проверке'), align: 'right' },
                ]}
                rows={(data?.items ?? []).map(row => ({
                    key: row.biz_id,
                    cells: [
                        <Link key="b" href={`/admin/billing/${row.biz_id}`} className="font-medium text-[var(--accent-primary)] hover:underline">
                            {row.businesses?.name ?? row.biz_id}
                        </Link>,
                        <span key="p">
                            {planLabel(row.plan_code, t)}
                            {row.billing_cycle ? <span className="type-caption block text-[var(--text-muted)]">{cycleLabel(row.billing_cycle, t)}</span> : null}
                            {row.pending_plan_code ? (
                                <span className="type-caption block text-[var(--text-muted)]">
                                    {t('adminBilling.table.nextPlan', 'далее: {plan}').replace('{plan}', planLabel(row.pending_plan_code, t))}
                                </span>
                            ) : null}
                        </span>,
                        <span key="s" className="flex flex-wrap gap-1">
                            <SubscriptionStatusBadge status={row.status} />
                            {row.cancel_at_period_end ? <Badge size="sm">{t('adminBilling.table.noRenewal', 'без продления')}</Badge> : null}
                        </span>,
                        <span key="u">{formatBillingDate(keyDate(row), locale)}</span>,
                        row.pending_payments > 0 ? <Badge key="n" variant="warning">{row.pending_payments}</Badge> : <span key="n">0</span>,
                    ],
                }))}
                emptyState={busy ? t('adminBilling.table.loading', 'Загрузка…') : t('adminBilling.table.empty', 'Подписок не найдено')}
            />
            {data ? <AdminPagination page={page} totalPages={totalPages} totalItems={data.total} onPageChange={setPage} isBusy={busy} /> : null}
        </div>
    );
}
