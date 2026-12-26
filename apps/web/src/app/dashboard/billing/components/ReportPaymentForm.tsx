'use client';

import { useId, useRef, useState } from 'react';

import {
    RECEIPT_ACCEPT,
    reportPaymentFormData,
    validateReportPayment,
    type ReportPaymentErrors,
    type ReportPaymentValues,
} from './reportPaymentValidation';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { billingErrorMessage, billingRequest } from '@/lib/billing/billingClient';
import { bishkekToday } from '@/lib/billing/billingFormat';
import type { BillingPayment } from '@/lib/billing/billingTypes';

/**
 * «Я оплатил»: method, statement date, bank reference, payer and an optional receipt
 * (multipart POST /api/dashboard/billing/invoices/[id]/report-payment). Owner and managers.
 */
export function ReportPaymentForm({
    invoiceId,
    issuedAt,
    onReported,
}: {
    invoiceId: string;
    issuedAt?: string | null;
    onReported: (payment: BillingPayment) => void;
}) {
    const { t } = useLanguage();
    const today = bishkekToday();
    const fileRef = useRef<HTMLInputElement | null>(null);
    const fileId = useId();
    const [values, setValues] = useState<ReportPaymentValues>({ method: 'bank_transfer', paid_on: today, bank_reference: '', payer_name: '', payer_inn: '' });
    const [receipt, setReceipt] = useState<File | null>(null);
    const [errors, setErrors] = useState<ReportPaymentErrors>({});
    const [submitError, setSubmitError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const issuedOn = issuedAt ? bishkekToday(new Date(issuedAt)) : null;
    const errorText = (key: string | undefined) => (key ? t(key) : undefined);
    const set = (field: keyof ReportPaymentValues) => (event: React.ChangeEvent<HTMLInputElement>) =>
        setValues(current => ({ ...current, [field]: event.target.value }));

    async function submit(event: React.FormEvent) {
        event.preventDefault();
        setSubmitError(null);
        const found = validateReportPayment(values, receipt, { today, issuedOn });
        setErrors(found);
        if (Object.keys(found).length > 0) return;
        setBusy(true);
        const result = await billingRequest<{ payment: BillingPayment }>(
            `/api/dashboard/billing/invoices/${encodeURIComponent(invoiceId)}/report-payment`,
            { method: 'POST', body: reportPaymentFormData(values, receipt) },
        );
        setBusy(false);
        if (!result.ok) {
            setSubmitError(billingErrorMessage(result, t));
            return;
        }
        setReceipt(null);
        if (fileRef.current) fileRef.current.value = '';
        onReported(result.data.payment);
    }

    return (
        <form onSubmit={submit} className="space-y-4" noValidate data-testid="report-payment-form">
            <div>
                <h3 className="type-label text-[var(--text-primary)]">{t('billing.report.title', 'Я оплатил')}</h3>
                <p className="type-caption mt-1 text-[var(--text-muted)]">
                    {t('billing.report.hint', 'Сообщите об оплате: укажите номер операции из банка или приложите чек. Kelchi проверит поступление и включит тариф.')}
                </p>
            </div>
            {submitError ? <AlertBanner variant="danger" message={submitError} /> : null}
            {errors.evidence ? <AlertBanner variant="warning" message={errorText(errors.evidence) ?? ''} compact /> : null}

            <fieldset>
                <legend className="type-caption mb-1.5 font-medium text-[var(--text-secondary)]">{t('billing.field.method', 'Способ оплаты')}</legend>
                <div className="flex flex-wrap gap-2">
                    {(['bank_transfer', 'qr'] as const).map(method => (
                        <label key={method} className={`motion-interactive inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[var(--radius-md)] border px-3 text-sm ${values.method === method ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]' : 'border-[var(--border-default)] text-[var(--text-primary)]'}`}>
                            <input
                                type="radio"
                                name="method"
                                value={method}
                                checked={values.method === method}
                                onChange={() => setValues(current => ({ ...current, method }))}
                            />
                            {method === 'qr' ? t('billing.payment.method.qr', 'QR-код') : t('billing.payment.method.bankTransfer', 'Банковский перевод')}
                        </label>
                    ))}
                </div>
                {errors.method ? <p role="alert" className="type-caption mt-1 text-[var(--status-danger)]">{errorText(errors.method)}</p> : null}
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-2">
                <Input
                    type="date"
                    name="paid_on"
                    label={t('billing.field.paidOn', 'Дата оплаты')}
                    value={values.paid_on}
                    max={today}
                    onChange={set('paid_on')}
                    error={errorText(errors.paid_on)}
                    helperText={t('billing.report.paidOnHint', 'Как в выписке банка.')}
                />
                <Input
                    name="bank_reference"
                    label={t('billing.field.bankReference', 'Номер операции в банке')}
                    value={values.bank_reference}
                    maxLength={100}
                    onChange={set('bank_reference')}
                    error={errorText(errors.bank_reference)}
                />
                <Input
                    name="payer_name"
                    label={t('billing.field.payerName', 'Плательщик')}
                    value={values.payer_name}
                    maxLength={200}
                    onChange={set('payer_name')}
                    error={errorText(errors.payer_name)}
                    helperText={t('billing.report.payerHint', 'ИП или организация, с чьего счёта оплачено.')}
                />
                <Input
                    name="payer_inn"
                    label={t('billing.field.payerInn', 'ИНН плательщика')}
                    value={values.payer_inn}
                    inputMode="numeric"
                    maxLength={14}
                    onChange={set('payer_inn')}
                    error={errorText(errors.payer_inn)}
                />
            </div>

            <div>
                <label htmlFor={fileId} className="type-caption mb-1.5 block font-medium text-[var(--text-secondary)]">
                    {t('billing.field.receipt', 'Чек')}
                </label>
                <input
                    ref={fileRef}
                    id={fileId}
                    type="file"
                    name="receipt"
                    accept={RECEIPT_ACCEPT}
                    onChange={event => setReceipt(event.target.files?.[0] ?? null)}
                    className="block w-full text-sm text-[var(--text-secondary)] file:mr-3 file:rounded-[var(--radius-md)] file:border-0 file:bg-[var(--surface-emphasis)] file:px-3 file:py-2 file:text-sm file:text-[var(--text-primary)]"
                />
                {errors.receipt ? (
                    <p role="alert" className="type-caption mt-1.5 text-[var(--status-danger)]">{errorText(errors.receipt)}</p>
                ) : (
                    <p className="type-caption mt-1.5 text-[var(--text-muted)]">{t('billing.report.receiptHint', 'JPEG, PNG, WebP или PDF до 5 МБ.')}</p>
                )}
            </div>

            <div className="flex justify-end">
                <Button type="submit" isLoading={busy} disabled={busy}>
                    {t('billing.report.submit', 'Сообщить об оплате')}
                </Button>
            </div>
        </form>
    );
}
