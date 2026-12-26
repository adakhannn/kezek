'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';

import { AdminFormSection } from '../../_components/AdminFormSection';

import {
    InvoiceActionButtons,
    IssueInvoiceForm,
    PaymentDecisionButtons,
    PromoAttachForm,
    RefundForm,
    SetSubscriptionForm,
} from './AdminBillingActions';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { InvoiceStatusBadge, PaymentStatusBadge, SubscriptionStatusBadge } from '@/components/billing/BillingStatusBadges';
import { cycleLabel, paymentMethodLabel, periodKindLabel } from '@/components/billing/InvoiceDocument';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Card } from '@/components/ui/Card';
import Link from '@/components/ui/IntentLink';
import { PageHeader } from '@/components/ui/PageHeader';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { billingErrorMessage, billingRequest } from '@/lib/billing/billingClient';
import { formatBillingDate, formatBillingDay, formatTyiyn, planDisplayName, planNameByCode } from '@/lib/billing/billingFormat';
import type { BillingCatalogPlan, BillingEntitlements, BillingInvoiceFull, BillingPayment } from '@/lib/billing/billingTypes';

type AdminPayment = BillingPayment & { biz_id: string; payer_inn: string | null; kkm_receipt_no: string | null; receipt_url: string | null };
type AdminRefund = { id: string; payment_id: string; amount_tyiyn: number; reason: string; reference: string | null; full_refund: boolean; created_at: string };
type AdminEvent = { id: string; actor: string | null; kind: string; payload: Record<string, unknown>; at: string };
type AdminAcceptance = { id: string; user_id: string; offer_version: string; accepted_at: string; ip: string | null; user_agent: string | null };

export type AdminBusinessBilling = {
    business: { id: string; name: string; slug: string | null; owner_id: string | null; tz: string | null; branch_limit: number; is_approved: boolean | null };
    entitlements: BillingEntitlements | null;
    invoices: BillingInvoiceFull[];
    payments: AdminPayment[];
    refunds: AdminRefund[];
    events: AdminEvent[];
    acceptances: AdminAcceptance[];
    /** This month's client chat messages by channel (20261231130000); null on an older database. */
    client_assistant_channels?: { web: number; whatsapp: number; telegram: number } | null;
};

function Field({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div>
            <dt className="type-caption text-[var(--text-muted)]">{label}</dt>
            <dd className="type-body break-words text-[var(--text-primary)]">{children || '—'}</dd>
        </div>
    );
}

/** Super admin: everything about one business's subscription, with the commands of TARIFFS §7. */
export function AdminBusinessBillingClient({ bizId }: { bizId: string }) {
    const { t, locale } = useLanguage();
    const [data, setData] = useState<AdminBusinessBilling | null>(null);
    const [plans, setPlans] = useState<BillingCatalogPlan[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [flash, setFlash] = useState<string | null>(null);

    const request = useCallback(() => Promise.all([
        billingRequest<AdminBusinessBilling>(`/admin/api/billing/businesses/${encodeURIComponent(bizId)}`),
        billingRequest<{ plans: BillingCatalogPlan[] }>('/admin/api/billing/plans'),
    ]), [bizId]);

    const apply = useCallback(([card, catalog]: Awaited<ReturnType<typeof request>>) => {
        if (!card.ok) { setError(billingErrorMessage(card, t)); return; }
        setError(null);
        setData(card.data);
        if (catalog.ok) setPlans(catalog.data.plans);
    }, [t]);

    useEffect(() => {
        let active = true;
        void request().then(result => { if (active) apply(result); });
        return () => { active = false; };
    }, [apply, request]);

    const load = () => request().then(apply);

    const done = (message: string) => { setFlash(message); void load(); };

    if (error) return <LoadFailedNotice message={error} onRetry={() => void load()} />;
    if (!data) return <Card className="p-6">{t('adminBilling.table.loading', 'Загрузка…')}</Card>;

    const ent = data.entitlements;
    const sub = ent?.subscription ?? null;
    const numberOf = new Map(data.invoices.map(invoice => [invoice.id, invoice.number]));
    const confirmed = data.payments.filter(payment => payment.status === 'confirmed').map(payment => ({
        id: payment.id,
        amount_tyiyn: payment.amount_tyiyn,
        paid_on: payment.paid_on,
        label: [numberOf.get(payment.invoice_id) ?? '', formatTyiyn(payment.amount_tyiyn, locale, t), formatBillingDay(payment.paid_on, locale)].filter(Boolean).join(' · '),
    }));

    return (
        <div className="space-y-6">
            <PageHeader
                title={data.business.name}
                description={t('adminBilling.card.description', 'Тариф, счета и оплаты бизнеса.')}
                actions={(
                    <div className="flex flex-wrap gap-2">
                        <Link href="/admin/billing" className={buttonStyles({ variant: 'ghost', size: 'sm' })}>{t('adminBilling.card.back', '← Все подписки')}</Link>
                        <Link href={`/admin/businesses/${data.business.id}`} className={buttonStyles({ variant: 'secondary', size: 'sm' })}>{t('adminBilling.card.business', 'Карточка бизнеса')}</Link>
                    </div>
                )}
            />
            {flash ? <AlertBanner variant="success" message={flash} onClose={() => setFlash(null)} closeLabel={t('common.close', 'Закрыть')} /> : null}

            <AdminFormSection title={t('adminBilling.card.subscription', 'Подписка и лимиты')}>
                {!ent?.launched ? <AlertBanner variant="info" compact message={t('adminBilling.card.notLaunched', 'Тарифы ещё не запущены: ограничения не действуют.')} /> : null}
                <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <Field label={t('adminBilling.table.plan', 'Тариф')}>{planDisplayName(ent?.plan, locale, ent?.plan?.code)}</Field>
                    <Field label={t('adminBilling.table.status', 'Статус')}><SubscriptionStatusBadge status={ent?.status} /></Field>
                    <Field label={t('billing.current.cycle', 'Период оплаты')}>{cycleLabel(sub?.billing_cycle, t)}</Field>
                    <Field label={t('adminBilling.card.trialEnds', 'Пробный период до')}>{formatBillingDate(sub?.trial_ends_at, locale)}</Field>
                    <Field label={t('adminBilling.card.periodEnd', 'Оплачено до')}>{formatBillingDate(sub?.current_period_end, locale)}</Field>
                    <Field label={t('adminBilling.card.graceEnds', 'Грейс до')}>{formatBillingDate(sub?.grace_ends_at, locale)}</Field>
                    <Field label={t('adminBilling.card.nextPlan', 'Со следующего периода')}>{planNameByCode(plans, sub?.pending_plan_code, locale)}</Field>
                    <Field label={t('billing.current.renewal', 'Продление')}>
                        {sub?.status !== 'active' && sub?.status !== 'past_due' ? '—'
                            : sub.cancel_at_period_end ? t('adminBilling.table.noRenewal', 'без продления') : t('adminBilling.card.renewalOn', 'включено')}
                    </Field>
                    <Field label={t('billing.usage.staff', 'Активные мастера')}>
                        {ent ? `${ent.usage.active_staff} / ${ent.limits.active_staff ?? '∞'}` : ''}
                    </Field>
                    <Field label={t('billing.usage.branches', 'Филиалы')}>
                        {ent ? `${ent.usage.branches} / ${ent.limits.branches ?? '∞'}` : ''}
                    </Field>
                    <Field label={t('billing.usage.whatsapp', 'WhatsApp-уведомления в этом месяце')}>
                        {ent ? `${ent.usage.whatsapp_this_month} / ${ent.limits.whatsapp_monthly ?? '∞'}` : ''}
                    </Field>
                    {typeof ent?.limits.assistant_monthly === 'number' ? (
                        <Field label={t('billing.usage.assistant', 'Вопросы ИИ-помощнику в этом месяце')}>
                            {`${ent.usage.assistant_this_month ?? 0} / ${ent.limits.assistant_monthly}`}
                        </Field>
                    ) : null}
                    {typeof ent?.limits.client_assistant_monthly === 'number' ? (
                        <Field label={t('billing.usage.clientAssistant', 'Сообщения чат-записи для клиентов в этом месяце')}>
                            {`${ent.usage.client_assistant_this_month ?? 0} / ${ent.limits.client_assistant_monthly}`}
                            {data.client_assistant_channels ? (
                                <span className="block type-caption text-[var(--text-muted)]" data-testid="admin-client-assistant-channels">
                                    {t('adminBilling.card.clientAssistantChannels')
                                        .replace('{web}', String(data.client_assistant_channels.web))
                                        .replace('{whatsapp}', String(data.client_assistant_channels.whatsapp))
                                        .replace('{telegram}', String(data.client_assistant_channels.telegram))}
                                </span>
                            ) : null}
                        </Field>
                    ) : null}
                    <Field label={t('adminBilling.card.priceLock', 'Цена зафиксирована до')}>{formatBillingDate(sub?.price_locked_until, locale)}</Field>
                    <Field label={t('billing.invoice.buyer', 'Покупатель')}>
                        {sub?.buyer?.legal_name ? [sub.buyer.legal_name, sub.buyer.inn, sub.buyer.address].filter(Boolean).join(', ') : ''}
                    </Field>
                    <Field label={t('adminBilling.card.features', 'Разделы')}>{(ent?.features ?? []).join(', ')}</Field>
                </dl>
                {ent && (ent.over_limit.active_staff || ent.over_limit.branches) ? (
                    <AlertBanner variant="warning" compact message={t('adminBilling.card.overLimit', 'Бизнес превышает лимиты тарифа.')} />
                ) : null}
            </AdminFormSection>

            <AdminFormSection title={t('adminBilling.card.payments', 'Оплаты')}>
                {data.payments.length === 0 ? <p className="type-body text-[var(--text-muted)]">{t('billing.history.noPayments', 'Оплат пока нет.')}</p> : (
                    <ul className="divide-y divide-[var(--border-subtle)]">
                        {data.payments.map(payment => (
                            <li key={payment.id} className="space-y-2 py-3" data-testid={`admin-payment-${payment.id}`}>
                                <div className="flex flex-wrap items-center gap-2">
                                    <PaymentStatusBadge status={payment.status} />
                                    <span className="type-body font-medium text-[var(--text-primary)]">{formatTyiyn(payment.amount_tyiyn, locale, t)}</span>
                                    <span className="type-caption text-[var(--text-muted)]">
                                        {[numberOf.get(payment.invoice_id) ?? '', paymentMethodLabel(payment.method, t), formatBillingDay(payment.paid_on, locale)].filter(Boolean).join(' · ')}
                                    </span>
                                </div>
                                <p className="type-caption text-[var(--text-secondary)]">
                                    {[payment.bank_reference, payment.payer_name, payment.payer_inn, payment.kkm_receipt_no].filter(Boolean).join(' · ')}
                                </p>
                                {payment.receipt_url ? (
                                    <a href={payment.receipt_url} target="_blank" rel="noopener noreferrer" className="type-caption text-[var(--accent-primary)] underline">
                                        {t('adminBilling.payment.receipt', 'Открыть чек (ссылка на 10 минут)')}
                                    </a>
                                ) : null}
                                {payment.reject_reason ? (
                                    <p className="type-caption text-[var(--status-danger)]">{t('billing.payment.rejectedReason', 'Отклонена: {reason}').replace('{reason}', payment.reject_reason)}</p>
                                ) : null}
                                {payment.status === 'pending' ? <PaymentDecisionButtons paymentId={payment.id} amountTyiyn={payment.amount_tyiyn} onDone={done} /> : null}
                            </li>
                        ))}
                    </ul>
                )}
            </AdminFormSection>

            <AdminFormSection title={t('adminBilling.card.invoices', 'Счета')}>
                {data.invoices.length === 0 ? <p className="type-body text-[var(--text-muted)]">{t('billing.history.noInvoices', 'Счетов пока нет.')}</p> : (
                    <ul className="divide-y divide-[var(--border-subtle)]">
                        {data.invoices.map(invoice => (
                            <li key={invoice.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                                <div className="min-w-0">
                                    <p className="type-body font-medium text-[var(--text-primary)]">{invoice.number}</p>
                                    <p className="type-caption text-[var(--text-muted)]">
                                        {[formatBillingDate(invoice.issued_at, locale), planNameByCode(plans, invoice.plan_code, locale), cycleLabel(invoice.billing_cycle, t), periodKindLabel(invoice.period_kind, t), invoice.promo_code ?? ''].filter(Boolean).join(' · ')}
                                    </p>
                                    {invoice.esf_number ? <p className="type-caption text-[var(--text-muted)]">{t('billing.invoice.esf', 'Номер ЭСФ')}: {invoice.esf_number}</p> : null}
                                    {invoice.void_reason ? <p className="type-caption text-[var(--text-muted)]">{t('billing.invoice.voidReason', 'Причина отмены')}: {invoice.void_reason}</p> : null}
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="type-body text-[var(--text-primary)]">{formatTyiyn(invoice.total_tyiyn, locale, t)}</span>
                                    <InvoiceStatusBadge status={invoice.status} />
                                    <InvoiceActionButtons invoiceId={invoice.id} status={invoice.status} hasEsf={Boolean(invoice.esf_number)} onDone={done} />
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
            </AdminFormSection>

            <div className="grid gap-6 lg:grid-cols-2">
                <AdminFormSection title={t('adminBilling.card.issueInvoice', 'Выставить счёт')} description={t('adminBilling.card.issueInvoiceHint', 'Счёт от имени Kelchi; промокод привяжется к подписке.')}>
                    <IssueInvoiceForm bizId={data.business.id} plans={plans} onDone={done} />
                </AdminFormSection>
                <AdminFormSection title={t('adminBilling.card.promo', 'Промокод')}>
                    <PromoAttachForm bizId={data.business.id} current={sub?.promo_code ?? null} onDone={done} />
                </AdminFormSection>
                <AdminFormSection title={t('adminBilling.card.refund', 'Возврат')} description={t('adminBilling.card.refundHint', 'В течение 14 дней после первой оплаты — полностью по заявлению; позже — по решению.')}>
                    <RefundForm payments={confirmed} onDone={done} />
                    {data.refunds.length ? (
                        <ul className="mt-3 space-y-1">
                            {data.refunds.map(refund => (
                                <li key={refund.id} className="type-caption text-[var(--text-secondary)]">
                                    {[formatBillingDate(refund.created_at, locale), formatTyiyn(refund.amount_tyiyn, locale, t), refund.reason, refund.reference ?? ''].filter(Boolean).join(' · ')}
                                </li>
                            ))}
                        </ul>
                    ) : null}
                </AdminFormSection>
                <AdminFormSection title={t('adminBilling.card.setSubscription', 'Ручная смена подписки')} description={t('adminBilling.card.setSubscriptionHint', 'Компенсация днями, договорённости. Причина обязательна.')}>
                    <SetSubscriptionForm bizId={data.business.id} plans={plans} onDone={done} />
                </AdminFormSection>
            </div>

            <AdminFormSection title={t('adminBilling.card.acceptances', 'Акцепты оферты')}>
                {data.acceptances.length === 0 ? <p className="type-body text-[var(--text-muted)]">{t('adminBilling.card.noAcceptances', 'Оферту ещё не принимали.')}</p> : (
                    <ul className="space-y-1">
                        {data.acceptances.map(item => (
                            <li key={item.id} className="type-caption break-words text-[var(--text-secondary)]">
                                {[formatBillingDate(item.accepted_at, locale, true), item.offer_version, item.user_id, item.ip ?? '', item.user_agent ?? ''].filter(Boolean).join(' · ')}
                            </li>
                        ))}
                    </ul>
                )}
            </AdminFormSection>

            <AdminFormSection title={t('adminBilling.card.events', 'Журнал')}>
                {data.events.length === 0 ? <p className="type-body text-[var(--text-muted)]">{t('adminBilling.card.noEvents', 'Событий нет.')}</p> : (
                    <ul className="divide-y divide-[var(--border-subtle)]">
                        {data.events.map(event => (
                            <li key={event.id} className="py-2">
                                <p className="type-caption text-[var(--text-muted)]">{[formatBillingDate(event.at, locale, true), event.actor ?? t('adminBilling.card.system', 'система')].join(' · ')}</p>
                                <p className="type-body font-mono text-xs text-[var(--text-primary)]">{event.kind}</p>
                                {Object.keys(event.payload ?? {}).length ? (
                                    <pre className="mt-1 max-w-full overflow-x-auto whitespace-pre-wrap break-all rounded bg-[var(--surface-emphasis)] p-2 text-[11px] text-[var(--text-secondary)]">
                                        {JSON.stringify(event.payload)}
                                    </pre>
                                ) : null}
                            </li>
                        ))}
                    </ul>
                )}
            </AdminFormSection>
        </div>
    );
}
