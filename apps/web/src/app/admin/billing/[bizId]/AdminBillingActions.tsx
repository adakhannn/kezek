'use client';

import { useState, type ReactNode } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { billingErrorMessage, billingSend } from '@/lib/billing/billingClient';
import { formatTyiyn, planDisplayName } from '@/lib/billing/billingFormat';
import type { BillingCatalogPlan } from '@/lib/billing/billingTypes';

type Done = (message: string) => void;

/** A super admin command: POST, then a success message or the localized error. */
function useCommand(onDone: Done) {
    const { t } = useLanguage();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    async function run(url: string, body: unknown, success: string): Promise<boolean> {
        setBusy(true);
        setError(null);
        const result = await billingSend(url, body);
        setBusy(false);
        if (!result.ok) {
            setError(billingErrorMessage(result, t));
            return false;
        }
        onDone(success);
        return true;
    }
    return { busy, error, setError, run };
}

/** A confirmation dialog with its own form fields and error. */
function ActionDialog({
    open,
    title,
    description,
    confirmLabel,
    confirmVariant = 'primary',
    busy,
    error,
    onClose,
    onConfirm,
    children,
}: {
    open: boolean;
    title: string;
    description?: string;
    confirmLabel: string;
    confirmVariant?: 'primary' | 'danger';
    busy: boolean;
    error: string | null;
    onClose: () => void;
    onConfirm: () => void;
    children?: ReactNode;
}) {
    const { t } = useLanguage();
    return (
        <Dialog
            open={open}
            onClose={() => { if (!busy) onClose(); }}
            dismissible={!busy}
            title={title}
            description={description}
            size="sm"
            footer={(
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>{t('common.cancel', 'Отмена')}</Button>
                    <Button type="button" variant={confirmVariant} onClick={onConfirm} isLoading={busy} data-testid="admin-billing-dialog-confirm">{confirmLabel}</Button>
                </div>
            )}
        >
            <div className="space-y-3">
                {error ? <AlertBanner variant="danger" message={error} compact /> : null}
                {children}
            </div>
        </Dialog>
    );
}

/** Confirm (optional KKM receipt number) or reject (reason) a reported payment. */
export function PaymentDecisionButtons({ paymentId, amountTyiyn, onDone }: { paymentId: string; amountTyiyn: number; onDone: Done }) {
    const { t, locale } = useLanguage();
    const [mode, setMode] = useState<'confirm' | 'reject' | null>(null);
    const [kkm, setKkm] = useState('');
    const [reason, setReason] = useState('');
    const command = useCommand(onDone);
    const close = () => { setMode(null); command.setError(null); };

    async function submit() {
        if (mode === 'confirm') {
            const ok = await command.run(`/admin/api/billing/payments/${paymentId}/confirm`, { kkm_receipt_no: kkm.trim() || null },
                t('adminBilling.payment.confirmed', 'Оплата подтверждена, тариф включён.'));
            if (ok) close();
            return;
        }
        if (reason.trim().length < 3) {
            command.setError(t('adminBilling.reasonTooShort', 'Укажите причину (от 3 символов).'));
            return;
        }
        const ok = await command.run(`/admin/api/billing/payments/${paymentId}/reject`, { reason: reason.trim() },
            t('adminBilling.payment.rejected', 'Оплата отклонена, владелец получит причину.'));
        if (ok) close();
    }

    return (
        <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => setMode('confirm')} data-testid={`confirm-payment-${paymentId}`}>
                {t('adminBilling.payment.confirm', 'Подтвердить')}
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => setMode('reject')} data-testid={`reject-payment-${paymentId}`}>
                {t('adminBilling.payment.reject', 'Отклонить')}
            </Button>
            <ActionDialog
                open={mode !== null}
                title={mode === 'confirm' ? t('adminBilling.payment.confirmTitle', 'Подтвердить оплату?') : t('adminBilling.payment.rejectTitle', 'Отклонить оплату?')}
                description={mode === 'confirm'
                    ? t('adminBilling.payment.confirmText', 'Проверьте поступление {amount} на счёт Kelchi. Счёт станет оплаченным, тариф включится сразу.').replace('{amount}', formatTyiyn(amountTyiyn, locale, t))
                    : t('adminBilling.payment.rejectText', 'Счёт останется открытым. Владелец получит сообщение с причиной.')}
                confirmLabel={mode === 'confirm' ? t('adminBilling.payment.confirm', 'Подтвердить') : t('adminBilling.payment.reject', 'Отклонить')}
                confirmVariant={mode === 'confirm' ? 'primary' : 'danger'}
                busy={command.busy}
                error={command.error}
                onClose={close}
                onConfirm={() => void submit()}
            >
                {mode === 'confirm' ? (
                    <Input label={t('billing.field.kkm', 'Номер чека ККМ')} value={kkm} maxLength={64} onChange={event => setKkm(event.target.value)} helperText={t('adminBilling.optional', 'Необязательно')} />
                ) : (
                    <Input label={t('billing.field.reason', 'Причина')} value={reason} maxLength={500} onChange={event => setReason(event.target.value)} name="reason" />
                )}
            </ActionDialog>
        </div>
    );
}

/** Void an open invoice (reason) or record the ESF number of a paid one. */
export function InvoiceActionButtons({ invoiceId, status, hasEsf, onDone }: { invoiceId: string; status: string; hasEsf: boolean; onDone: Done }) {
    const { t } = useLanguage();
    const [mode, setMode] = useState<'void' | 'esf' | null>(null);
    const [value, setValue] = useState('');
    const command = useCommand(onDone);
    const close = () => { setMode(null); setValue(''); command.setError(null); };

    async function submit() {
        if (mode === 'void') {
            if (value.trim().length < 3) { command.setError(t('adminBilling.reasonTooShort', 'Укажите причину (от 3 символов).')); return; }
            if (await command.run(`/admin/api/billing/invoices/${invoiceId}/void`, { reason: value.trim() }, t('adminBilling.invoice.voided', 'Счёт отменён, номер сохранён.'))) close();
            return;
        }
        if (!value.trim()) { command.setError(t('adminBilling.invoice.esfRequired', 'Укажите номер ЭСФ.')); return; }
        if (await command.run(`/admin/api/billing/invoices/${invoiceId}/esf`, { esf_number: value.trim() }, t('adminBilling.invoice.esfSaved', 'Номер ЭСФ сохранён.'))) close();
    }

    if (status !== 'issued' && (status !== 'paid' || hasEsf)) return null;
    return (
        <>
            {status === 'issued' ? (
                <Button type="button" size="sm" variant="ghost" onClick={() => setMode('void')}>{t('adminBilling.invoice.void', 'Отменить счёт')}</Button>
            ) : (
                <Button type="button" size="sm" variant="ghost" onClick={() => setMode('esf')}>{t('adminBilling.invoice.esf', 'Внести ЭСФ')}</Button>
            )}
            <ActionDialog
                open={mode !== null}
                title={mode === 'void' ? t('adminBilling.invoice.voidTitle', 'Отменить счёт?') : t('adminBilling.invoice.esfTitle', 'Номер ЭСФ')}
                description={mode === 'void'
                    ? t('adminBilling.invoice.voidText', 'Счёт нельзя будет оплатить; номер остаётся занятым. Документ не удаляется.')
                    : t('adminBilling.invoice.esfText', 'Номер из ИС ЭСФ вносится один раз и потом не меняется.')}
                confirmLabel={mode === 'void' ? t('adminBilling.invoice.void', 'Отменить счёт') : t('adminBilling.save', 'Сохранить')}
                confirmVariant={mode === 'void' ? 'danger' : 'primary'}
                busy={command.busy}
                error={command.error}
                onClose={close}
                onConfirm={() => void submit()}
            >
                <Input
                    label={mode === 'void' ? t('billing.field.reason', 'Причина') : t('billing.field.esf', 'Номер ЭСФ')}
                    value={value}
                    maxLength={mode === 'void' ? 500 : 64}
                    onChange={event => setValue(event.target.value)}
                />
            </ActionDialog>
        </>
    );
}

/** Whole som (with an optional decimal comma) to tyiyn; null when not a positive amount. */
export function somToTyiyn(value: string): number | null {
    const normalized = value.trim().replace(/\s/g, '').replace(',', '.');
    if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
    const tyiyn = Math.round(Number(normalized) * 100);
    return tyiyn > 0 ? tyiyn : null;
}

/** A refund of a confirmed payment (the 14-day rule is the super admin's decision). */
export function RefundForm({ payments, onDone }: { payments: Array<{ id: string; amount_tyiyn: number; paid_on: string; label: string }>; onDone: Done }) {
    const { t, locale } = useLanguage();
    const [paymentId, setPaymentId] = useState(payments[0]?.id ?? '');
    const [amount, setAmount] = useState('');
    const [reason, setReason] = useState('');
    const [reference, setReference] = useState('');
    const [confirm, setConfirm] = useState(false);
    const command = useCommand(message => { setAmount(''); setReason(''); setReference(''); onDone(message); });
    const selected = payments.find(payment => payment.id === paymentId);
    if (!payments.length) return <p className="type-body text-[var(--text-muted)]">{t('adminBilling.refund.none', 'Нет подтверждённых оплат для возврата.')}</p>;

    function open(event: React.FormEvent) {
        event.preventDefault();
        if (!somToTyiyn(amount)) { command.setError(t('adminBilling.refund.amountInvalid', 'Укажите сумму в сомах, например 990 или 990,50.')); return; }
        if (reason.trim().length < 3) { command.setError(t('adminBilling.reasonTooShort', 'Укажите причину (от 3 символов).')); return; }
        command.setError(null);
        setConfirm(true);
    }

    async function submit() {
        const tyiyn = somToTyiyn(amount);
        if (!tyiyn) return;
        const ok = await command.run('/admin/api/billing/refunds', {
            payment_id: paymentId, amount_tyiyn: tyiyn, reason: reason.trim(), reference: reference.trim() || null,
        }, t('adminBilling.refund.done', 'Возврат записан.'));
        if (ok) setConfirm(false);
    }

    return (
        <form onSubmit={open} className="space-y-3" data-testid="admin-refund-form">
            {command.error && !confirm ? <AlertBanner variant="danger" message={command.error} compact /> : null}
            <Select label={t('adminBilling.refund.payment', 'Оплата')} value={paymentId} onChange={event => setPaymentId(event.target.value)}>
                {payments.map(payment => <option key={payment.id} value={payment.id}>{payment.label}</option>)}
            </Select>
            <div className="grid gap-3 sm:grid-cols-2">
                <Input label={t('adminBilling.refund.amount', 'Сумма, сом')} value={amount} inputMode="decimal" onChange={event => setAmount(event.target.value)} name="amount" />
                <Input label={t('adminBilling.refund.reference', 'Референс возврата')} value={reference} maxLength={100} onChange={event => setReference(event.target.value)} helperText={t('adminBilling.optional', 'Необязательно')} />
            </div>
            <Input label={t('billing.field.reason', 'Причина')} value={reason} maxLength={500} onChange={event => setReason(event.target.value)} name="refund_reason" />
            <div className="flex justify-end"><Button type="submit" variant="secondary">{t('adminBilling.refund.submit', 'Оформить возврат')}</Button></div>
            <ActionDialog
                open={confirm}
                title={t('adminBilling.refund.confirmTitle', 'Оформить возврат?')}
                description={t('adminBilling.refund.confirmText', 'Возврат {amount} по оплате {payment}. Запись нельзя изменить; полный возврат оплаты текущего периода переведёт бизнес на «Старт».')
                    .replace('{amount}', formatTyiyn(somToTyiyn(amount) ?? 0, locale, t))
                    .replace('{payment}', selected?.label ?? '')}
                confirmLabel={t('adminBilling.refund.submit', 'Оформить возврат')}
                confirmVariant="danger"
                busy={command.busy}
                error={command.error}
                onClose={() => setConfirm(false)}
                onConfirm={() => void submit()}
            />
        </form>
    );
}

/** An invoice issued by the super admin, optionally with a promo code. */
export function IssueInvoiceForm({ bizId, plans, onDone }: { bizId: string; plans: BillingCatalogPlan[]; onDone: Done }) {
    const { t, locale } = useLanguage();
    const paid = plans.filter(plan => plan.price_month_som > 0);
    const [plan, setPlan] = useState(paid[0]?.code ?? '');
    const [cycle, setCycle] = useState<'month' | 'year'>('month');
    const [promo, setPromo] = useState('');
    const command = useCommand(onDone);
    return (
        <form
            className="space-y-3"
            onSubmit={event => {
                event.preventDefault();
                void command.run('/admin/api/billing/invoices', { biz_id: bizId, plan_code: plan, billing_cycle: cycle, promo_code: promo.trim().toUpperCase() || null },
                    t('adminBilling.invoice.issued', 'Счёт выставлен.'));
            }}
        >
            {command.error ? <AlertBanner variant="danger" message={command.error} compact /> : null}
            <div className="grid gap-3 sm:grid-cols-3">
                <Select label={t('billing.field.plan', 'Тариф')} value={plan} onChange={event => setPlan(event.target.value)}>
                    {paid.map(item => <option key={item.code} value={item.code}>{planDisplayName(item, locale)}</option>)}
                </Select>
                <Select label={t('billing.field.cycle', 'Период')} value={cycle} onChange={event => setCycle(event.target.value === 'year' ? 'year' : 'month')}>
                    <option value="month">{t('billing.cycle.month', 'Месяц')}</option>
                    <option value="year">{t('billing.cycle.year', 'Год')}</option>
                </Select>
                <Input label={t('billing.field.promoCode', 'Промокод')} value={promo} maxLength={32} onChange={event => setPromo(event.target.value)} helperText={t('adminBilling.optional', 'Необязательно')} />
            </div>
            <div className="flex justify-end"><Button type="submit" isLoading={command.busy} disabled={!plan}>{t('adminBilling.invoice.issue', 'Выставить счёт')}</Button></div>
        </form>
    );
}

/** End of a Bishkek calendar day as an ISO time with the zone (period_end of the manual change). */
export function bishkekDayEnd(day: string): string | null {
    return /^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day}T23:59:59+06:00` : null;
}

/** A manual change of the subscription (compensation, agreements), with a required reason. */
export function SetSubscriptionForm({ bizId, plans, onDone }: { bizId: string; plans: BillingCatalogPlan[]; onDone: Done }) {
    const { t, locale } = useLanguage();
    const [status, setStatus] = useState<'free' | 'trialing' | 'active'>('active');
    const [plan, setPlan] = useState(plans.find(item => item.price_month_som > 0)?.code ?? plans[0]?.code ?? '');
    const [cycle, setCycle] = useState<'month' | 'year'>('month');
    const [periodEnd, setPeriodEnd] = useState('');
    const [reason, setReason] = useState('');
    const [confirm, setConfirm] = useState(false);
    const command = useCommand(message => { setReason(''); onDone(message); });

    function open(event: React.FormEvent) {
        event.preventDefault();
        if (status !== 'free' && !bishkekDayEnd(periodEnd)) { command.setError(t('adminBilling.set.periodRequired', 'Укажите дату окончания периода.')); return; }
        if (reason.trim().length < 5) { command.setError(t('adminBilling.set.reasonTooShort', 'Укажите причину (от 5 символов).')); return; }
        command.setError(null);
        setConfirm(true);
    }

    async function submit() {
        const body = status === 'free'
            ? { status, reason: reason.trim() }
            : status === 'trialing'
                ? { status, period_end: bishkekDayEnd(periodEnd), reason: reason.trim() }
                : { status, plan_code: plan, billing_cycle: cycle, period_end: bishkekDayEnd(periodEnd), reason: reason.trim() };
        if (await command.run(`/admin/api/billing/subscriptions/${bizId}/set`, body, t('adminBilling.set.done', 'Подписка изменена.'))) setConfirm(false);
    }

    return (
        <form onSubmit={open} className="space-y-3" data-testid="admin-set-subscription">
            {command.error && !confirm ? <AlertBanner variant="danger" message={command.error} compact /> : null}
            <div className="grid gap-3 sm:grid-cols-2">
                <Select label={t('adminBilling.table.status', 'Статус')} value={status} onChange={event => setStatus(event.target.value as 'free' | 'trialing' | 'active')}>
                    <option value="active">{t('billing.status.active', 'Оплачен')}</option>
                    <option value="trialing">{t('billing.status.trialing', 'Пробный период')}</option>
                    <option value="free">{t('billing.status.free', 'Бесплатный')}</option>
                </Select>
                {status !== 'free' ? (
                    <Input type="date" label={t('billing.field.periodEnd', 'Дата окончания периода')} value={periodEnd} onChange={event => setPeriodEnd(event.target.value)} />
                ) : null}
                {status === 'active' ? (
                    <>
                        <Select label={t('billing.field.plan', 'Тариф')} value={plan} onChange={event => setPlan(event.target.value)}>
                            {plans.map(item => <option key={item.code} value={item.code}>{planDisplayName(item, locale)}</option>)}
                        </Select>
                        <Select label={t('billing.field.cycle', 'Период')} value={cycle} onChange={event => setCycle(event.target.value === 'year' ? 'year' : 'month')}>
                            <option value="month">{t('billing.cycle.month', 'Месяц')}</option>
                            <option value="year">{t('billing.cycle.year', 'Год')}</option>
                        </Select>
                    </>
                ) : null}
            </div>
            <Input label={t('billing.field.reason', 'Причина')} value={reason} maxLength={500} onChange={event => setReason(event.target.value)} name="set_reason" />
            <div className="flex justify-end"><Button type="submit" variant="secondary">{t('adminBilling.set.submit', 'Изменить подписку')}</Button></div>
            <ActionDialog
                open={confirm}
                title={t('adminBilling.set.confirmTitle', 'Изменить подписку вручную?')}
                description={t('adminBilling.set.confirmText', 'Изменение попадёт в журнал с вашей причиной. Оплаты и счета не меняются.')}
                confirmLabel={t('adminBilling.set.submit', 'Изменить подписку')}
                busy={command.busy}
                error={command.error}
                onClose={() => setConfirm(false)}
                onConfirm={() => void submit()}
            />
        </form>
    );
}

/** Attach a promo code to the subscription (applies to the next invoices) or remove it. */
export function PromoAttachForm({ bizId, current, onDone }: { bizId: string; current: string | null; onDone: Done }) {
    const { t } = useLanguage();
    const [code, setCode] = useState('');
    const command = useCommand(message => { setCode(''); onDone(message); });
    return (
        <form
            className="space-y-3"
            onSubmit={event => {
                event.preventDefault();
                void command.run(`/admin/api/billing/subscriptions/${bizId}/promo`, { code: code.trim().toUpperCase() }, t('adminBilling.promo.attached', 'Промокод привязан.'));
            }}
        >
            {command.error ? <AlertBanner variant="danger" message={command.error} compact /> : null}
            <p className="type-body text-[var(--text-secondary)]">
                {current
                    ? t('adminBilling.promo.current', 'Сейчас: {code}').replace('{code}', current)
                    : t('adminBilling.promo.noneAttached', 'Промокод не привязан.')}
            </p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <Input label={t('billing.field.promoCode', 'Промокод')} value={code} maxLength={32} onChange={event => setCode(event.target.value)} containerClassName="sm:max-w-xs" />
                <Button type="submit" variant="secondary" isLoading={command.busy} disabled={!code.trim()}>{t('adminBilling.promo.attach', 'Привязать')}</Button>
                {current ? (
                    <Button
                        type="button"
                        variant="ghost"
                        disabled={command.busy}
                        onClick={() => void command.run(`/admin/api/billing/subscriptions/${bizId}/promo`, { code: null }, t('adminBilling.promo.removed', 'Промокод отвязан.'))}
                    >
                        {t('adminBilling.promo.remove', 'Отвязать')}
                    </Button>
                ) : null}
            </div>
        </form>
    );
}
