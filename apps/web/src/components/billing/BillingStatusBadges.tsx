'use client';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Badge, type BadgeVariant } from '@/components/ui/Badge';
import type { BillingInvoiceStatus, BillingPaymentStatus, BillingStatus } from '@/lib/billing/billingTypes';

const SUBSCRIPTION: Record<BillingStatus, [string, BadgeVariant]> = {
    trialing: ['billing.status.trialing', 'info'],
    active: ['billing.status.active', 'success'],
    past_due: ['billing.status.pastDue', 'warning'],
    free: ['billing.status.free', 'neutral'],
};

const INVOICE: Record<BillingInvoiceStatus, [string, BadgeVariant]> = {
    issued: ['billing.invoice.status.issued', 'warning'],
    paid: ['billing.invoice.status.paid', 'success'],
    void: ['billing.invoice.status.void', 'neutral'],
};

const PAYMENT: Record<BillingPaymentStatus, [string, BadgeVariant]> = {
    pending: ['billing.payment.status.pending', 'warning'],
    confirmed: ['billing.payment.status.confirmed', 'success'],
    rejected: ['billing.payment.status.rejected', 'danger'],
};

export function SubscriptionStatusBadge({ status }: { status: BillingStatus | null | undefined }) {
    const { t } = useLanguage();
    if (!status || !SUBSCRIPTION[status]) return null;
    const [key, variant] = SUBSCRIPTION[status];
    return <Badge variant={variant}>{t(key)}</Badge>;
}

export function InvoiceStatusBadge({ status }: { status: BillingInvoiceStatus }) {
    const { t } = useLanguage();
    const entry = INVOICE[status];
    if (!entry) return <Badge>{status}</Badge>;
    return <Badge variant={entry[1]}>{t(entry[0])}</Badge>;
}

export function PaymentStatusBadge({ status }: { status: BillingPaymentStatus }) {
    const { t } = useLanguage();
    const entry = PAYMENT[status];
    if (!entry) return <Badge>{status}</Badge>;
    return <Badge variant={entry[1]}>{t(entry[0])}</Badge>;
}
