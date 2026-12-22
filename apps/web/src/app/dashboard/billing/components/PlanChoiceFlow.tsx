'use client';

import { Fragment, useState, type ReactNode } from 'react';

import {
    firstPlanFlowStep,
    instructionsFromSeller,
    planChangeKind,
    planPrice,
    validateBuyer,
    type BuyerErrors,
    type BuyerValues,
    type PlanFlowStep,
} from './planChoice';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { cycleLabel, InvoiceDocument } from '@/components/billing/InvoiceDocument';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { planLimitLines } from '@/lib/billing/aiQuotaText';
import { billingErrorMessage, billingSend, type BillingApiFailure } from '@/lib/billing/billingClient';
import { daysUntil, formatBillingDate, formatSom, planDisplayName, taxWording } from '@/lib/billing/billingFormat';
import type { BillingCycle, BillingInvoiceFull, BillingOverview } from '@/lib/billing/billingTypes';

/** Splits a text at {slot} markers and puts nodes in their place. */
export function withSlots(text: string, slots: Record<string, ReactNode>): ReactNode[] {
    return text.split(/(\{[a-zA-Z]+\})/).map((part, index) => {
        const name = /^\{([a-zA-Z]+)\}$/.exec(part)?.[1];
        return <Fragment key={index}>{name && name in slots ? slots[name] : part}</Fragment>;
    });
}

/**
 * The plan choice of the owner (TARIFFS §3, §6а): buyer details when missing → the offer step
 * (price, period, tax wording, grace and refund terms; an unchecked acceptance box) → the invoice.
 * A cheaper plan than the paid one is a downgrade from the next period instead.
 */
export function PlanChoiceFlow({
    bizId,
    overview,
    planCode,
    cycle,
    onClose,
    onChanged,
    onDowngraded,
}: {
    /** The business the page was opened for: every command names it. */
    bizId: string;
    overview: BillingOverview;
    planCode: string;
    cycle: BillingCycle;
    onClose: () => void;
    /** Reload the overview (after an invoice, buyer details or a refused outdated offer). */
    onChanged: () => Promise<void> | void;
    onDowngraded: (message: string) => void;
}) {
    const { t, locale } = useLanguage();
    const plan = overview.plans.find(item => item.code === planCode);
    const [step, setStep] = useState<PlanFlowStep>(() => firstPlanFlowStep(overview, planCode));
    const buyer = overview.entitlements?.subscription?.buyer ?? null;
    const [buyerValues, setBuyerValues] = useState<BuyerValues>({ legal_name: buyer?.legal_name ?? '', inn: buyer?.inn ?? '', address: buyer?.address ?? '' });
    const [buyerErrors, setBuyerErrors] = useState<BuyerErrors>({});
    const [accepted, setAccepted] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [invoice, setInvoice] = useState<{ invoice: BillingInvoiceFull; reused: boolean } | null>(null);

    if (!plan) return null;
    const planName = planDisplayName(plan, locale);
    const kind = planChangeKind(overview.plans, overview.entitlements, planCode);
    const sub = overview.entitlements?.subscription ?? null;
    // Whole days, as confirm_billing_payment counts them (a started day is not carried).
    // The plan would not fit what the business already has: nothing is removed, adding is blocked.
    const usage = overview.entitlements?.usage;
    const staffOver = usage && plan.max_active_staff !== null && usage.active_staff > plan.max_active_staff ? usage.active_staff : 0;
    const branchesOver = usage && usage.branches > plan.max_branches ? usage.branches : 0;
    const trialDaysCarried = sub?.status === 'trialing' ? Math.max(0, daysUntil(sub.trial_ends_at) - 1) : 0;
    const offerAccepted = overview.offer.accepted;
    const offerUrl = overview.offer.url;
    const rulesUrl = overview.offer.tariff_rules_url;

    function fail(result: BillingApiFailure) {
        setError(billingErrorMessage(result, t));
    }

    async function saveBuyer(event: React.FormEvent) {
        event.preventDefault();
        setError(null);
        const found = validateBuyer(buyerValues);
        setBuyerErrors(found);
        if (Object.keys(found).length) return;
        setBusy(true);
        const result = await billingSend('/api/dashboard/billing/buyer', {
            legal_name: buyerValues.legal_name.trim(),
            inn: buyerValues.inn.trim(),
            address: buyerValues.address.trim(),
        }, 'POST', bizId);
        setBusy(false);
        if (!result.ok) return fail(result);
        await onChanged();
        setStep('offer');
    }

    async function issue() {
        setError(null);
        if (!offerAccepted && !accepted) {
            setError(t('billing.offer.mustAccept', 'Отметьте, что принимаете оферту и правила тарифов.'));
            return;
        }
        setBusy(true);
        if (!offerAccepted) {
            const acceptance = await billingSend('/api/dashboard/billing/accept-offer', { offer_version: overview.offer.version ?? '' }, 'POST', bizId);
            if (!acceptance.ok) {
                setBusy(false);
                if (acceptance.error === 'offer_outdated') {
                    setAccepted(false);
                    await onChanged();
                }
                return fail(acceptance);
            }
        }
        const result = await billingSend<{ invoice: BillingInvoiceFull; reused?: boolean }>('/api/dashboard/billing/invoices', {
            plan_code: planCode,
            billing_cycle: cycle,
        }, 'POST', bizId);
        setBusy(false);
        if (!result.ok) {
            if (result.error === 'downgrade_next_period') { setStep('downgrade'); return; }
            if (result.error === 'buyer_missing') setStep('buyer');
            if (result.error === 'offer_not_accepted' || result.error === 'offer_outdated') {
                setAccepted(false);
                await onChanged();
            }
            return fail(result);
        }
        setInvoice({ invoice: result.data.invoice, reused: Boolean(result.data.reused) });
        setStep('invoice');
        await onChanged();
    }

    async function downgrade() {
        setError(null);
        setBusy(true);
        const result = await billingSend('/api/dashboard/billing/downgrade', { plan_code: planCode }, 'POST', bizId);
        setBusy(false);
        if (!result.ok) return fail(result);
        await onChanged();
        onDowngraded(
            t('billing.downgrade.done', 'Готово: «{plan}» начнёт действовать со следующего периода.').replace('{plan}', planName),
        );
    }

    const stepTitle = step === 'buyer' ? t('billing.flow.buyerTitle', 'Реквизиты покупателя')
        : step === 'downgrade' ? t('billing.flow.downgradeTitle', 'Переход на более дешёвый тариф')
            : step === 'invoice' ? t('billing.flow.invoiceTitle', 'Счёт выставлен')
                : t('billing.flow.offerTitle', 'Подтверждение тарифа');

    const price = formatSom(planPrice(plan, cycle), locale, t);
    const grace = overview.terms.grace_days ?? 7;
    const refund = overview.terms.refund_days ?? 14;

    return (
        <Dialog open onClose={busy ? () => undefined : onClose} dismissible={!busy} title={stepTitle} description={planName} size="lg">
            <div className="space-y-4" data-testid={`plan-flow-${step}`}>
                {error ? <AlertBanner variant="danger" message={error} /> : null}

                {step === 'buyer' ? (
                    <form onSubmit={saveBuyer} className="space-y-4" noValidate>
                        <p className="type-body text-[var(--text-secondary)]">
                            {t('billing.buyer.hint', 'Оферта адресована ИП и организациям. Укажите покупателя один раз — данные попадут в счёт.')}
                        </p>
                        <Input
                            name="legal_name"
                            label={t('billing.field.legalName', 'Наименование покупателя')}
                            placeholder={t('billing.buyer.legalNamePlaceholder', 'ИП Асанова А. или ОсОО «Береке»')}
                            value={buyerValues.legal_name}
                            maxLength={300}
                            onChange={event => setBuyerValues(current => ({ ...current, legal_name: event.target.value }))}
                            error={buyerErrors.legal_name ? t(buyerErrors.legal_name) : undefined}
                        />
                        <Input
                            name="inn"
                            label={t('billing.field.inn', 'ИНН')}
                            inputMode="numeric"
                            maxLength={14}
                            value={buyerValues.inn}
                            onChange={event => setBuyerValues(current => ({ ...current, inn: event.target.value.replace(/\D/g, '') }))}
                            error={buyerErrors.inn ? t(buyerErrors.inn) : undefined}
                            helperText={t('billing.buyer.innHint', '14 цифр.')}
                        />
                        <Input
                            name="address"
                            label={t('billing.field.address', 'Адрес')}
                            value={buyerValues.address}
                            maxLength={500}
                            onChange={event => setBuyerValues(current => ({ ...current, address: event.target.value }))}
                            error={buyerErrors.address ? t(buyerErrors.address) : undefined}
                        />
                        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                            <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>{t('common.cancel', 'Отмена')}</Button>
                            <Button type="submit" isLoading={busy}>{t('billing.buyer.save', 'Сохранить и продолжить')}</Button>
                        </div>
                    </form>
                ) : null}

                {step === 'offer' ? (
                    <div className="space-y-4">
                        <dl className="grid gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] p-4 sm:grid-cols-2">
                            <div>
                                <dt className="type-caption text-[var(--text-muted)]">{t('billing.offer.plan', 'Тариф')}</dt>
                                <dd className="type-body font-semibold text-[var(--text-primary)]">{planName}</dd>
                            </div>
                            <div>
                                <dt className="type-caption text-[var(--text-muted)]">{t('billing.offer.price', 'Цена')}</dt>
                                <dd className="type-body font-semibold text-[var(--text-primary)]" data-testid="plan-flow-price">
                                    {`${price} · ${cycleLabel(cycle, t)}`}
                                </dd>
                            </div>
                            <div className="sm:col-span-2">
                                <dt className="type-caption text-[var(--text-muted)]">{t('billing.offer.tax', 'Налоги')}</dt>
                                <dd className="type-body text-[var(--text-primary)]">{taxWording(overview.tax_profile, t)}</dd>
                            </div>
                            <div className="sm:col-span-2" data-testid="plan-flow-includes">
                                <dt className="type-caption text-[var(--text-muted)]">{t('billing.offer.includes', 'Что входит')}</dt>
                                <dd className="type-body text-[var(--text-primary)]">
                                    <ul className="space-y-0.5">
                                        {planLimitLines(plan, t, locale).map(line => <li key={line}>{line}</li>)}
                                    </ul>
                                </dd>
                            </div>
                        </dl>
                        <ul className="type-body list-disc space-y-1.5 pl-5 text-[var(--text-secondary)]">
                            {kind === 'upgrade' ? (
                                <li>{t('billing.offer.upgradeNote', 'Новый тариф начнёт действовать после подтверждения оплаты. Неиспользованные дни текущего тарифа перейдут в дни нового по стоимости.')}</li>
                            ) : null}
                            {kind === 'renewal' && sub?.current_period_end ? (
                                <li>{t('billing.offer.renewalNote', 'Новый период начнётся после {date} — дни не теряются.').replace('{date}', formatBillingDate(sub.current_period_end, locale))}</li>
                            ) : null}
                            {kind === 'new' ? (
                                <li>{t('billing.offer.newNote', 'Период начнётся с дня подтверждения оплаты.')}</li>
                            ) : null}
                            {staffOver ? (
                                <li data-testid="plan-flow-staff-over">{t('billing.offer.staffOver', 'В этом тарифе до {limit} активных мастеров, а у вас {count}. Ничего не удалится, но добавить или включить мастера не получится, пока не отключите лишних.')
                                    .replace('{limit}', String(plan.max_active_staff)).replace('{count}', String(staffOver))}</li>
                            ) : null}
                            {branchesOver ? (
                                <li data-testid="plan-flow-branches-over">{t('billing.offer.branchesOver', 'В этом тарифе до {limit} филиалов, а у вас {count}. Ничего не удалится, но новый филиал добавить не получится.')
                                    .replace('{limit}', String(plan.max_branches)).replace('{count}', String(branchesOver))}</li>
                            ) : null}
                            {kind !== 'renewal' && sub?.status === 'trialing' && trialDaysCarried > 0 ? (
                                <li>{t('billing.offer.trialCarryNote', 'Оставшиеся {days} дн. пробного периода добавятся к оплаченному периоду. «{plan}» начнёт действовать после подтверждения оплаты.')
                                    .replace('{days}', String(trialDaysCarried)).replace('{plan}', planName)}</li>
                            ) : null}
                            <li>{t('billing.offer.manualPayment', 'Оплата вручную по счёту: переводом или по QR. Деньги автоматически не списываются.')}</li>
                            <li>{t('billing.offer.graceTerms', 'Если не продлить вовремя, {days} дней сохраняется полный доступ, затем бизнес переходит на «Старт». Данные не удаляются.').replace('{days}', String(grace))}</li>
                            <li>{t('billing.offer.refundTerms', 'Возврат — полностью в течение {days} дней после первой оплаты по заявлению владельца.').replace('{days}', String(refund))}</li>
                        </ul>
                        {offerAccepted ? (
                            <p className="type-caption text-[var(--text-muted)]">
                                {t('billing.offer.alreadyAccepted', 'Оферта версии {version} принята {date}.')
                                    .replace('{version}', overview.offer.version ?? '')
                                    .replace('{date}', formatBillingDate(overview.offer.accepted_at, locale))}
                                {' '}
                                {offerUrl ? <a href={offerUrl} target="_blank" rel="noopener noreferrer" className="text-[var(--accent-primary)] underline">{t('billing.offer.offerLink', 'оферта')}</a> : null}
                            </p>
                        ) : (
                            <label className="flex cursor-pointer items-start gap-3 rounded-[var(--radius-md)] border border-[var(--border-default)] p-3">
                                <input
                                    type="checkbox"
                                    name="accept_offer"
                                    checked={accepted}
                                    onChange={event => setAccepted(event.target.checked)}
                                    className="mt-1 h-4 w-4"
                                    data-testid="accept-offer"
                                />
                                <span className="type-body text-[var(--text-primary)]">
                                    {withSlots(t('billing.offer.accept', 'Я принимаю {offer} и {rules} (версия {version}).'), {
                                        offer: <a href={offerUrl ?? '#'} target="_blank" rel="noopener noreferrer" className="text-[var(--accent-primary)] underline">{t('billing.offer.offerLinkFull', 'публичную оферту')}</a>,
                                        rules: <a href={rulesUrl ?? '#'} target="_blank" rel="noopener noreferrer" className="text-[var(--accent-primary)] underline">{t('billing.offer.rulesLink', 'правила тарифов')}</a>,
                                        version: overview.offer.version ?? '—',
                                    })}
                                </span>
                            </label>
                        )}
                        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                            <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>{t('common.cancel', 'Отмена')}</Button>
                            <Button type="button" onClick={() => void issue()} isLoading={busy} disabled={busy || (!offerAccepted && !accepted)} data-testid="plan-flow-issue">
                                {t('billing.offer.getInvoice', 'Получить счёт на {amount}').replace('{amount}', price)}
                            </Button>
                        </div>
                    </div>
                ) : null}

                {step === 'downgrade' ? (
                    <div className="space-y-4">
                        <p className="type-body text-[var(--text-primary)]">
                            {sub?.current_period_end
                                ? t('billing.downgrade.text', '«{plan}» начнёт действовать со следующего периода — после {date}. До этого работает текущий тариф, счёт на продление придёт уже на «{plan}».')
                                    .replace(/\{plan\}/g, planName)
                                    .replace('{date}', formatBillingDate(sub.current_period_end, locale))
                                : t('billing.downgrade.textNoDate', '«{plan}» начнёт действовать со следующего периода.').replace('{plan}', planName)}
                        </p>
                        {staffOver || branchesOver ? (
                            <div data-testid="plan-flow-downgrade-over"><AlertBanner
                                variant="warning"
                                compact
                                title={t('billing.downgrade.over', 'Обратите внимание:')}
                                message={[
                                    staffOver ? t('billing.offer.staffOver', 'В этом тарифе до {limit} активных мастеров, а у вас {count}. Ничего не удалится, но добавить или включить мастера не получится, пока не отключите лишних.')
                                        .replace('{limit}', String(plan.max_active_staff)).replace('{count}', String(staffOver)) : '',
                                    branchesOver ? t('billing.offer.branchesOver', 'В этом тарифе до {limit} филиалов, а у вас {count}. Ничего не удалится, но новый филиал добавить не получится.')
                                        .replace('{limit}', String(plan.max_branches)).replace('{count}', String(branchesOver)) : '',
                                ].filter(Boolean).join(' ')}
                            /></div>
                        ) : (
                            <p className="type-caption text-[var(--text-muted)]">
                                {t('billing.downgrade.limitsNote', 'Если мастеров или филиалов больше лимита нового тарифа, ничего не удалится: добавлять новых будет нельзя, пока не отключите лишних.')}
                            </p>
                        )}
                        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                            <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>{t('common.cancel', 'Отмена')}</Button>
                            <Button type="button" onClick={() => void downgrade()} isLoading={busy} data-testid="plan-flow-downgrade-confirm">
                                {t('billing.downgrade.confirm', 'Перейти со следующего периода')}
                            </Button>
                        </div>
                    </div>
                ) : null}

                {step === 'invoice' && invoice ? (
                    <div className="space-y-4">
                        {invoice.reused ? (
                            <AlertBanner variant="info" message={t('billing.flow.reused', 'Этот счёт уже был выставлен — оплатите его.')} compact />
                        ) : (
                            <AlertBanner variant="success" message={t('billing.flow.issued', 'Счёт выставлен. Оплатите его по реквизитам ниже и нажмите «Я оплатил».')} compact />
                        )}
                        <InvoiceDocument
                            invoice={invoice.invoice}
                            planName={planName}
                            payments={[]}
                            instructions={instructionsFromSeller(invoice.invoice.seller)}
                        />
                        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                            <Link
                                href={`/dashboard/billing/invoices/${invoice.invoice.id}`}
                                className={buttonStyles({ variant: 'secondary' })}
                                target="_blank"
                            >
                                {t('billing.invoice.print', 'Открыть для печати')}
                            </Link>
                            <Button type="button" onClick={onClose}>{t('billing.flow.done', 'Готово')}</Button>
                        </div>
                    </div>
                ) : null}
            </div>
        </Dialog>
    );
}
