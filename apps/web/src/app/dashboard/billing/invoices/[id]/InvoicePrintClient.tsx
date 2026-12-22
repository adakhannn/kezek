'use client';

import { useState } from 'react';

import { ReportPaymentForm } from '../../components/ReportPaymentForm';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { InvoiceDocument } from '@/components/billing/InvoiceDocument';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { billingRequest } from '@/lib/billing/billingClient';
import { planDisplayName } from '@/lib/billing/billingFormat';
import type { BillingInvoiceDetail } from '@/lib/billing/billingTypes';

/** Print: only the invoice, on white, without the dashboard chrome. */
const PRINT_CSS = `@media print {
  body * { visibility: hidden !important; }
  #billing-invoice-print, #billing-invoice-print * { visibility: visible !important; }
  #billing-invoice-print { position: absolute; inset: 0 auto auto 0; width: 100%; padding: 0; background: #fff; color: #000; box-shadow: none; border: 0; }
  .billing-no-print { display: none !important; }
}`;

export function InvoicePrintClient({ initial, canReport }: { initial: BillingInvoiceDetail; canReport: boolean }) {
    const { t, locale } = useLanguage();
    const [detail, setDetail] = useState(initial);
    const [done, setDone] = useState(false);
    const { invoice } = detail;
    const planName = planDisplayName(detail.plan, locale, invoice.plan_code);
    const pending = detail.payments.some(payment => payment.status === 'pending');

    async function reload() {
        const result = await billingRequest<BillingInvoiceDetail>(`/api/dashboard/billing/invoices/${encodeURIComponent(invoice.id)}`);
        if (result.ok) setDetail(result.data);
    }

    return (
        <main className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6 lg:p-8">
            <style>{PRINT_CSS}</style>
            <div className="billing-no-print flex flex-wrap items-center justify-between gap-2">
                <Link href="/dashboard/billing" className={buttonStyles({ variant: 'ghost', size: 'sm' })}>
                    {t('billing.invoice.back', '← Тариф и оплата')}
                </Link>
                <Button type="button" size="sm" variant="secondary" onClick={() => window.print()} data-testid="billing-print">
                    {t('billing.invoice.printButton', 'Печать')}
                </Button>
            </div>
            <Card id="billing-invoice-print" variant="elevated" padding="lg">
                <InvoiceDocument invoice={invoice} planName={planName} payments={detail.payments} instructions={detail.payment_instructions} />
            </Card>
            {done ? (
                <AlertBanner className="billing-no-print" variant="success" message={t('billing.report.done', 'Спасибо! Оплата отправлена на проверку — ожидает подтверждения (до 1 рабочего дня).')} />
            ) : null}
            {invoice.status === 'issued' && canReport && !pending ? (
                <Card className="billing-no-print" variant="elevated" padding="lg">
                    <ReportPaymentForm invoiceId={invoice.id} issuedAt={invoice.issued_at} onReported={() => { setDone(true); void reload(); }} />
                </Card>
            ) : null}
        </main>
    );
}
