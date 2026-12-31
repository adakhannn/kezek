'use client';

import { clsx } from 'clsx';
import { useState } from 'react';

import { ReportPaymentForm } from './ReportPaymentForm';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { InvoiceStatusBadge, PaymentStatusBadge, SubscriptionStatusBadge } from '@/components/billing/BillingStatusBadges';
import { cycleLabel, InvoiceAmounts, PaymentInstructionsBlock, PaymentLine, paymentMethodLabel, periodKindLabel } from '@/components/billing/InvoiceDocument';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import Link from '@/components/ui/IntentLink';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { aiCountText } from '@/lib/billing/aiQuotaText';
import { daysUntil, formatBillingDate, formatBillingDay, formatCount, formatTyiyn, planDisplayName, planNameByCode } from '@/lib/billing/billingFormat';
import type { BillingAiState, BillingEntitlements, BillingInvoiceSummary, BillingOverview, BillingPayment } from '@/lib/billing/billingTypes';

/** The status line of the current plan (trial days left, paid until, grace end, free). */
export function statusLine(overview: BillingOverview, t: (key: string, fallback?: string) => string, locale: string, now = Date.now()): string {
    const ent = overview.entitlements;
    const sub = ent?.subscription ?? null;
    switch (ent?.status) {
        case 'trialing': {
            const days = daysUntil(sub?.trial_ends_at, now);
            return t('billing.current.trialing', 'Пробный период: осталось {days} дн., до {date}.')
                .replace('{days}', String(days))
                .replace('{date}', formatBillingDate(sub?.trial_ends_at, locale));
        }
        case 'active':
            return t('billing.current.active', 'Оплачен до {date}.').replace('{date}', formatBillingDate(sub?.current_period_end, locale));
        case 'past_due':
            return t('billing.current.pastDue', 'Оплаченный период закончился {end}. Полный доступ сохраняется до {grace}, затем — «Старт».')
                .replace('{end}', formatBillingDate(sub?.current_period_end, locale))
                .replace('{grace}', formatBillingDate(sub?.grace_ends_at, locale));
        case 'free':
            return t('billing.current.free', 'Бесплатный тариф. Онлайн-запись работает без ограничений по времени.');
        default:
            return '';
    }
}

/** Current plan: name, status, cycle, renewal state with cancel/resume, pending downgrade. */
export function CurrentPlanCard({
    overview,
    busy,
    onRenewal,
    onClearDowngrade,
}: {
    overview: BillingOverview;
    busy: boolean;
    onRenewal: (cancel: boolean) => void;
    onClearDowngrade: () => void;
}) {
    const { t, locale } = useLanguage();
    const [confirmCancel, setConfirmCancel] = useState(false);
    const ent = overview.entitlements;
    const sub = ent?.subscription ?? null;
    const paid = sub && (sub.status === 'active' || sub.status === 'past_due');
    const planName = planDisplayName(ent?.plan, locale, ent?.plan?.code ?? null);

    return (
        <Card variant="elevated" padding="lg" data-testid="billing-current-plan">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                    <p className="type-caption text-[var(--text-muted)]">{t('billing.current.title', 'Текущий тариф')}</p>
                    <h2 className="mt-1 text-2xl font-bold text-[var(--text-primary)]">{planName || '—'}</h2>
                    <p className="type-body mt-2 text-[var(--text-secondary)]" data-testid="billing-status-line">{statusLine(overview, t, locale)}</p>
                </div>
                <SubscriptionStatusBadge status={ent?.status} />
            </div>

            <dl className="mt-4 grid gap-3 border-t border-[var(--border-subtle)] pt-4 sm:grid-cols-2">
                {paid && sub?.billing_cycle ? (
                    <div>
                        <dt className="type-caption text-[var(--text-muted)]">{t('billing.current.cycle', 'Период оплаты')}</dt>
                        <dd className="type-body text-[var(--text-primary)]">{cycleLabel(sub.billing_cycle, t)}</dd>
                    </div>
                ) : null}
                {paid ? (
                    <div>
                        <dt className="type-caption text-[var(--text-muted)]">{t('billing.current.renewal', 'Продление')}</dt>
                        <dd className="type-body text-[var(--text-primary)]">
                            {sub?.cancel_at_period_end
                                ? t('billing.current.renewalCancelled', 'Отменено: после {date} — «Старт».').replace('{date}', formatBillingDate(sub.current_period_end, locale))
                                : t('billing.current.renewalManual', 'Вручную: счёт на продление придёт за {days} дн. до конца периода.').replace('{days}', String(overview.terms.renewal_notice_days ?? 7))}
                        </dd>
                    </div>
                ) : null}
                {sub?.promo_code ? (
                    <div>
                        <dt className="type-caption text-[var(--text-muted)]">{t('billing.current.promo', 'Промокод')}</dt>
                        <dd className="type-body text-[var(--text-primary)]">{sub.promo_code}</dd>
                    </div>
                ) : null}
            </dl>

            {sub?.pending_plan_code ? (
                <AlertBanner
                    className="mt-4"
                    variant="info"
                    compact
                    message={t('billing.current.pendingDowngrade', 'Со следующего периода — тариф «{plan}».').replace('{plan}', planNameByCode(overview.plans, sub.pending_plan_code, locale))}
                    action={overview.can_manage ? (
                        <Button type="button" size="sm" variant="secondary" onClick={onClearDowngrade} disabled={busy}>
                            {t('billing.current.keepPlan', 'Оставить текущий')}
                        </Button>
                    ) : undefined}
                />
            ) : null}

            {paid && overview.can_cancel_renewal ? (
                <div className="mt-4 flex flex-wrap gap-2">
                    {sub?.cancel_at_period_end ? (
                        <Button type="button" variant="secondary" onClick={() => onRenewal(false)} disabled={busy} data-testid="billing-resume-renewal">
                            {t('billing.current.resume', 'Возобновить продление')}
                        </Button>
                    ) : (
                        <Button type="button" variant="ghost" onClick={() => setConfirmCancel(true)} disabled={busy} data-testid="billing-cancel-renewal">
                            {t('billing.current.cancel', 'Отменить продление')}
                        </Button>
                    )}
                </div>
            ) : null}

            <ConfirmDialog
                open={confirmCancel}
                onClose={() => setConfirmCancel(false)}
                onConfirm={() => { setConfirmCancel(false); onRenewal(true); }}
                title={t('billing.current.cancelTitle', 'Отменить продление?')}
                message={t('billing.current.cancelText', 'Оплаченный период доработает до {date}, затем бизнес перейдёт на «Старт». Данные не удаляются. Продление можно возобновить до конца периода.')
                    .replace('{date}', formatBillingDate(sub?.current_period_end, locale))}
                confirmLabel={t('billing.current.cancelConfirm', 'Отменить продление')}
                cancelLabel={t('common.cancel', 'Отмена')}
                confirmVariant="danger"
            />
        </Card>
    );
}

function UsageRow({ label, used, limit, testId, state, resetsAt }: {
    label: string;
    used: number;
    limit: number | null;
    testId: string;
    /** What works by the piece, WhatsApp and the AI features: off reads «не входит»; quota and cost_cap read «лимит исчерпан до {date}» whatever the counter says. */
    state?: BillingAiState;
    resetsAt?: string | null;
}) {
    const { t, locale } = useLanguage();
    const unlimited = limit === null;
    const off = state === 'off' || (!unlimited && limit === 0 && used === 0);
    const exhausted = state === 'quota' || state === 'cost_cap';
    const over = !unlimited && used > limit;
    const percent = unlimited ? 0 : exhausted ? 100 : limit === 0 ? (used > 0 ? 100 : 0) : Math.min(100, Math.round((used / limit) * 100));
    const count = (value: number) => formatCount(value, locale);
    let value: string;
    if (off) value = t('billing.usage.notIncluded', 'не входит');
    else if (exhausted) value = t('billing.usage.exhausted', 'лимит исчерпан до {date}').replace('{date}', formatBillingDate(resetsAt, locale));
    else if (unlimited) value = t('billing.usage.unlimited', '{used} · без лимита').replace('{used}', count(used));
    else value = t('billing.usage.ofLimit', '{used} из {limit}').replace('{used}', count(used)).replace('{limit}', count(limit));
    return (
        <div data-testid={testId} data-state={state}>
            {/* «лимит исчерпан до 1 января 2027» goes under the label where the line has no room for both, and on two lines where it has none for it alone. */}
            <div className={clsx('flex items-baseline justify-between gap-x-2', exhausted && 'flex-wrap')}>
                <span className="type-body text-[var(--text-primary)]">{label}</span>
                <span className={clsx('type-caption', !exhausted && 'shrink-0 whitespace-nowrap', over || exhausted ? 'font-semibold text-[var(--status-danger)]' : 'text-[var(--text-secondary)]')}>
                    {value}
                </span>
            </div>
            {!unlimited && !off && limit > 0 ? (
                <div
                    className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[var(--surface-emphasis)]"
                    role="progressbar"
                    aria-label={label}
                    aria-valuemin={0}
                    aria-valuemax={limit}
                    aria-valuenow={exhausted ? limit : used}
                >
                    <div
                        className={clsx('h-full rounded-full', over || exhausted ? 'bg-[var(--status-danger)]' : percent >= 90 ? 'bg-[var(--status-warning)]' : 'bg-[var(--accent-primary)]')}
                        style={{ width: `${percent}%` }}
                    />
                </div>
            ) : null}
        </div>
    );
}

/**
 * The AI rows of the usage (20261231110000): effective quotas, so the prelaunch and trial values show as they apply,
 * and the state the assistants enforce (ai_state), so a feature that refuses never shows room left.
 */
function AiUsageRows({ ent }: { ent: BillingEntitlements }) {
    const { t } = useLanguage();
    return (
        <>
            {typeof ent.limits.assistant_monthly === 'number' ? (
                <UsageRow
                    testId="usage-assistant"
                    label={t('billing.usage.assistant', 'Вопросы ИИ-помощнику в этом месяце')}
                    used={ent.usage.assistant_this_month ?? 0}
                    limit={ent.limits.assistant_monthly}
                    state={ent.ai_state?.assistant}
                    resetsAt={ent.ai_resets_at}
                />
            ) : null}
            {typeof ent.limits.client_assistant_monthly === 'number' ? (
                <UsageRow
                    testId="usage-client-assistant"
                    label={t('billing.usage.clientAssistant', 'Сообщения чат-записи для клиентов в этом месяце')}
                    used={ent.usage.client_assistant_this_month ?? 0}
                    limit={ent.limits.client_assistant_monthly}
                    state={ent.ai_state?.client_assistant}
                    resetsAt={ent.ai_resets_at}
                />
            ) : null}
        </>
    );
}

const hasAiUsage = (ent: BillingEntitlements) => typeof ent.limits.assistant_monthly === 'number' || typeof ent.limits.client_assistant_monthly === 'number';

/**
 * During a trial, one note per AI feature whose trial limit is below the plan's own quota (the trial plan from the
 * catalog); none when they are equal or the feature is off.
 */
export function aiTrialNotes(overview: BillingOverview, t: (key: string, fallback?: string) => string, locale: 'ru' | 'ky' | 'en'): { key: 'assistant' | 'client-assistant'; text: string }[] {
    const ent = overview.entitlements;
    if (ent?.status !== 'trialing') return [];
    const plan = overview.plans.find(item => item.code === (ent.plan?.code ?? ent.subscription?.plan_code));
    if (!plan) return [];
    const notes: { key: 'assistant' | 'client-assistant'; text: string }[] = [];
    const assistant = ent.limits.assistant_monthly;
    if (typeof assistant === 'number' && assistant > 0 && typeof plan.assistant_monthly_quota === 'number' && assistant < plan.assistant_monthly_quota) {
        notes.push({ key: 'assistant', text: t('billing.usage.assistantTrialNote')
            .replace('{limit}', aiCountText('questions', assistant, t, locale))
            .replace('{plan}', aiCountText('questions', plan.assistant_monthly_quota, t, locale)) });
    }
    const chat = ent.limits.client_assistant_monthly;
    if (typeof chat === 'number' && chat > 0 && typeof plan.client_assistant_monthly_quota === 'number' && chat < plan.client_assistant_monthly_quota) {
        notes.push({ key: 'client-assistant', text: t('billing.usage.clientAssistantTrialNote')
            .replace('{limit}', aiCountText('messages', chat, t, locale))
            .replace('{plan}', aiCountText('messages', plan.client_assistant_monthly_quota, t, locale)) });
    }
    return notes;
}

/** WhatsApp messages to clients this month: before launch the quota of billing_settings, after it the one of the plan. */
function WhatsAppUsageRow({ ent }: { ent: BillingEntitlements }) {
    const { t } = useLanguage();
    const [used, limit] = [ent.usage.whatsapp_this_month, ent.limits.whatsapp_monthly];
    // The messages renew with the AI limits, on the first day of the next month.
    const usedUp = limit !== null && limit > 0 && used >= limit;
    return (
        <UsageRow testId="usage-whatsapp" label={t('billing.usage.whatsapp', 'WhatsApp-уведомления в этом месяце')} used={used} limit={limit}
            state={usedUp ? 'quota' : undefined} resetsAt={ent.ai_resets_at} />
    );
}

/** Usage against the limits: active masters, branches, WhatsApp, AI questions and client chat messages this month. */
export function UsageCard({ overview }: { overview: BillingOverview }) {
    const { t, locale } = useLanguage();
    const ent = overview.entitlements;
    if (!ent) return null;
    return (
        <Card variant="elevated" padding="lg" data-testid="billing-usage">
            <SectionHeader title={t('billing.usage.title', 'Лимиты и использование')} />
            <div className="mt-4 space-y-4">
                <UsageRow testId="usage-staff" label={t('billing.usage.staff', 'Активные мастера')} used={ent.usage.active_staff} limit={ent.limits.active_staff} />
                <UsageRow testId="usage-branches" label={t('billing.usage.branches', 'Филиалы')} used={ent.usage.branches} limit={ent.limits.branches} />
                <WhatsAppUsageRow ent={ent} />
                <AiUsageRows ent={ent} />
            </div>
            <p className="type-caption mt-4 text-[var(--text-muted)]">
                {t('billing.usage.note', 'В приложении, Telegram и по e-mail уведомления клиентам не ограничены на любом тарифе. В WhatsApp пишем только тем, у кого нет приложения и Telegram.')}
            </p>
            {aiTrialNotes(overview, t, locale).map(note => (
                <p key={note.key} className="type-caption mt-2 text-[var(--text-muted)]" data-testid={`usage-ai-note-${note.key}`}>{note.text}</p>
            ))}
        </Card>
    );
}

/** Before launch only what Kelchi pays for by the piece has limits, WhatsApp messages and the AI features: the usage of this month and whom it touches. */
export function PrelaunchUsage({ overview }: { overview: BillingOverview }) {
    const { t } = useLanguage();
    const ent = overview.entitlements;
    // Null: a database without 20261231920000, where WhatsApp has no limit before launch.
    const whatsapp = typeof ent?.limits.whatsapp_monthly === 'number';
    if (!ent || (!whatsapp && !hasAiUsage(ent))) return null;
    return (
        <section className="mt-5 rounded-[var(--radius-card)] border border-[var(--border-subtle)] p-4" data-testid="billing-prelaunch-usage">
            <h3 className="type-label text-[var(--text-primary)]">{t('billing.usage.prelaunchTitle', 'Лимиты до запуска тарифов')}</h3>
            <div className="mt-3 space-y-4">
                {whatsapp ? <WhatsAppUsageRow ent={ent} /> : null}
                {whatsapp ? <p className="type-caption text-[var(--text-secondary)]" data-testid="usage-whatsapp-note">{t('billing.usage.whatsappPrelaunchNote')}</p> : null}
                <AiUsageRows ent={ent} />
            </div>
        </section>
    );
}

/** The over-limit banner after a downgrade or a lapse: nothing is deleted, adding is blocked. */
export function OverLimitBanner({ overview, onUpgrade }: { overview: BillingOverview; onUpgrade: () => void }) {
    const { t } = useLanguage();
    const over = overview.entitlements?.over_limit;
    if (!over || (!over.active_staff && !over.branches)) return null;
    const parts: string[] = [];
    if (over.active_staff) parts.push(t('billing.overLimit.staff', 'активных мастеров больше лимита тарифа'));
    if (over.branches) parts.push(t('billing.overLimit.branches', 'филиалов больше лимита тарифа'));
    const prefix = t('billing.overLimit.prefix', 'Сейчас');
    const explanation = t('billing.overLimit.text', 'Ничего не удалено, но добавить или включить мастера и филиал нельзя. Перейдите на подходящий тариф или отключите лишних мастеров.');
    return (
        <AlertBanner
            variant="warning"
            title={t('billing.overLimit.title', 'Превышен лимит тарифа')}
            message={`${prefix} ${parts.join(', ')}. ${explanation}`}
            action={(
                <div className="flex flex-col gap-2 sm:flex-row">
                    {overview.can_manage ? (
                        <Button type="button" size="sm" onClick={onUpgrade}>{t('billing.overLimit.upgrade', 'Выбрать тариф')}</Button>
                    ) : null}
                    {over.active_staff ? (
                        <Link href="/dashboard/staff" className={buttonStyles({ variant: 'secondary', size: 'sm' })}>{t('billing.overLimit.staffList', 'К сотрудникам')}</Link>
                    ) : null}
                </div>
            )}
        />
    );
}

/**
 * More active masters than the plan allows: the owner picks who keeps online booking (at most the
 * limit). The rest stay active for the desk. Without a choice the first added stay online.
 */
export function OnlineStaffCard({ overview, busy, onSave }: { overview: BillingOverview; busy: boolean; onSave: (ids: string[]) => void }) {
    const { t } = useLanguage();
    const data = overview.online_staff ?? null;
    const [picked, setPicked] = useState<string[] | null>(null);
    if (!data) return null;
    const current = picked ?? data.staff.filter(row => row.online).map(row => row.id);
    const toggle = (id: string) => setPicked(current.includes(id) ? current.filter(x => x !== id) : [...current, id]);
    return (
        <Card variant="elevated" padding="lg" data-testid="billing-online-staff">
            <SectionHeader
                title={t('billing.onlineStaff.title', 'Кто принимает онлайн-запись')}
                description={t('billing.onlineStaff.description', 'На тарифе онлайн-запись доступна {limit} мастерам. Отметьте, кому её оставить; остальные работают через ресепшен.').replace('{limit}', String(data.limit))}
            />
            <ul className="mt-3 divide-y divide-[var(--border-subtle)]">
                {data.staff.map(row => {
                    const checked = current.includes(row.id);
                    const blocked = !checked && current.length >= data.limit;
                    return (
                        <li key={row.id} className="flex items-center justify-between gap-3 py-2.5">
                            <label className={clsx('flex items-center gap-3', blocked && 'opacity-60')}>
                                <input
                                    type="checkbox"
                                    className="h-5 w-5"
                                    checked={checked}
                                    disabled={!overview.can_manage || busy || blocked}
                                    onChange={() => toggle(row.id)}
                                    data-testid={`online-staff-${row.id}`}
                                />
                                <span className="type-body text-[var(--text-primary)]">{row.full_name}</span>
                            </label>
                            <span className="type-caption text-[var(--text-muted)]">
                                {row.online ? t('billing.onlineStaff.online', 'онлайн') : t('billing.onlineStaff.deskOnly', 'только ресепшен')}
                            </span>
                        </li>
                    );
                })}
            </ul>
            {overview.can_manage ? (
                <div className="mt-4 flex items-center justify-between gap-3">
                    <p className="type-caption text-[var(--text-muted)]">
                        {t('billing.onlineStaff.count', 'Выбрано {count} из {limit}').replace('{count}', String(current.length)).replace('{limit}', String(data.limit))}
                    </p>
                    <Button type="button" size="sm" disabled={busy || picked === null} onClick={() => { onSave(current); setPicked(null); }} data-testid="online-staff-save">
                        {t('billing.onlineStaff.save', 'Сохранить')}
                    </Button>
                </div>
            ) : null}
        </Card>
    );
}

/** An open invoice on the dashboard: amounts, how to pay, payments and the «Я оплатил» form. */
export function OpenInvoiceCard({
    overview,
    invoice,
    onReported,
}: {
    overview: BillingOverview;
    invoice: BillingInvoiceSummary;
    onReported: (payment: BillingPayment) => void;
}) {
    const { t, locale } = useLanguage();
    const planName = planNameByCode(overview.plans, invoice.plan_code, locale);
    const payments = overview.payments.filter(payment => payment.invoice_id === invoice.id);
    const pending = invoice.has_pending_payment || payments.some(payment => payment.status === 'pending');
    return (
        <Card variant="elevated" padding="lg" data-testid="billing-open-invoice">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div>
                    <h2 className="type-section-title text-[var(--text-primary)]">
                        {t('billing.invoice.title', 'Счёт № {number}').replace('{number}', invoice.number)}
                    </h2>
                    <p className="type-caption mt-1 text-[var(--text-muted)]">
                        {`${planName} · ${cycleLabel(invoice.billing_cycle, t)} · ${periodKindLabel(invoice.period_kind, t)}`}
                    </p>
                    {invoice.due_at ? (
                        <p className="type-caption text-[var(--text-muted)]">
                            {t('billing.invoice.payUntil', 'Оплатить до {date}').replace('{date}', formatBillingDate(invoice.due_at, locale))}
                        </p>
                    ) : null}
                </div>
                <InvoiceStatusBadge status={invoice.status} />
            </div>
            <div className="mt-4"><InvoiceAmounts invoice={invoice} /></div>
            {overview.payment_instructions ? (
                <div className="mt-4">
                    <PaymentInstructionsBlock instructions={overview.payment_instructions} number={invoice.number} planName={planName} />
                </div>
            ) : null}
            {payments.length ? (
                <ul className="mt-4 space-y-2">{payments.map(payment => <PaymentLine key={payment.id} payment={payment} />)}</ul>
            ) : null}
            {pending ? (
                <AlertBanner className="mt-4" variant="info" compact message={t('billing.payment.pendingBanner', 'Оплата на проверке. Ожидает подтверждения (до 1 рабочего дня). Мы сообщим, когда тариф включится.')} />
            ) : overview.can_report_payment ? (
                <div className="mt-5 border-t border-[var(--border-subtle)] pt-5">
                    <ReportPaymentForm invoiceId={invoice.id} issuedAt={invoice.issued_at} onReported={onReported} />
                </div>
            ) : null}
            <div className="mt-4">
                <Link href={`/dashboard/billing/invoices/${invoice.id}`} className="type-caption text-[var(--accent-primary)] underline" data-testid="billing-invoice-print-link">
                    {t('billing.invoice.print', 'Открыть для печати')}
                </Link>
            </div>
        </Card>
    );
}

/** History: invoices and payments of the business. */
export function BillingHistory({ overview }: { overview: BillingOverview }) {
    const { t, locale } = useLanguage();
    const numberOf = new Map(overview.invoices.map(invoice => [invoice.id, invoice.number]));
    return (
        <Card variant="elevated" padding="lg" data-testid="billing-history">
            <SectionHeader title={t('billing.history.title', 'История')} />
            <h3 className="type-label mt-4 text-[var(--text-secondary)]">{t('billing.history.invoices', 'Счета')}</h3>
            {overview.invoices.length === 0 ? (
                <p className="type-body mt-2 text-[var(--text-muted)]">{t('billing.history.noInvoices', 'Счетов пока нет.')}</p>
            ) : (
                <ul className="mt-2 divide-y divide-[var(--border-subtle)]">
                    {overview.invoices.map(invoice => (
                        <li key={invoice.id} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                            <div className="min-w-0">
                                <Link href={`/dashboard/billing/invoices/${invoice.id}`} className="type-body font-medium text-[var(--accent-primary)] hover:underline">
                                    {invoice.number}
                                </Link>
                                <p className="type-caption text-[var(--text-muted)]">
                                    {`${formatBillingDate(invoice.issued_at, locale)} · ${planNameByCode(overview.plans, invoice.plan_code, locale)} · ${cycleLabel(invoice.billing_cycle, t)}`}
                                </p>
                            </div>
                            <div className="flex items-center gap-2">
                                <span className="type-body text-[var(--text-primary)]">{formatTyiyn(invoice.total_tyiyn, locale, t)}</span>
                                <InvoiceStatusBadge status={invoice.status} />
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            <h3 className="type-label mt-6 text-[var(--text-secondary)]">{t('billing.history.payments', 'Оплаты')}</h3>
            {overview.payments.length === 0 ? (
                <p className="type-body mt-2 text-[var(--text-muted)]">{t('billing.history.noPayments', 'Оплат пока нет.')}</p>
            ) : (
                <ul className="mt-2 divide-y divide-[var(--border-subtle)]">
                    {overview.payments.map(payment => (
                        <li key={payment.id} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                            <div className="min-w-0">
                                <p className="type-body text-[var(--text-primary)]">
                                    {`${formatBillingDay(payment.paid_on, locale)} · ${paymentMethodLabel(payment.method, t)}`}
                                </p>
                                <p className="type-caption text-[var(--text-muted)]">
                                    {t('billing.history.forInvoice', 'По счёту {number}').replace('{number}', numberOf.get(payment.invoice_id) ?? '—')}
                                    {payment.status === 'rejected' && payment.reject_reason ? ' · ' : ''}
                                    {payment.status === 'rejected' && payment.reject_reason
                                        ? t('billing.payment.rejectedReason', 'Отклонена: {reason}').replace('{reason}', payment.reject_reason)
                                        : null}
                                    {payment.refunded_tyiyn ? ' · ' : ''}
                                    {payment.refunded_tyiyn
                                        ? t('billing.payment.refunded', 'Возвращено: {amount}').replace('{amount}', formatTyiyn(payment.refunded_tyiyn, locale, t))
                                        : null}
                                </p>
                            </div>
                            <div className="flex items-center gap-2">
                                <span className="type-body text-[var(--text-primary)]">{formatTyiyn(payment.amount_tyiyn, locale, t)}</span>
                                <PaymentStatusBadge status={payment.status} />
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </Card>
    );
}
