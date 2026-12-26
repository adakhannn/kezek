import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { InvoicePrintClient } from './InvoicePrintClient';

import { getT } from '@/app/_components/i18n/server';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { getBizContextForManagers } from '@/lib/authBiz';
import { resolveBillingRole } from '@/lib/billing/billingDashboardHttpService';
import { loadBillingInvoice } from '@/lib/billing/billingDashboardService';
import type { BillingInvoiceDetail } from '@/lib/billing/billingTypes';
import { logError } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return { title: t('billing.invoice.metaTitle', 'Счёт — Kelchi'), robots: { index: false, follow: false } };
}

/** The printable invoice of the current business (GET /api/dashboard/billing/invoices/[id] data). */
export default async function BillingInvoicePage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    if (!UUID.test(id)) notFound();
    const { supabase, userId, bizId } = await getBizContextForManagers();
    const admin = getServiceClient();
    const [role, result] = await Promise.all([
        resolveBillingRole({ supabase, admin, userId, bizId }),
        loadBillingInvoice(admin, bizId, id),
    ]);
    if (!result.ok) {
        if (result.status === 404) notFound();
        logError('DashboardBillingInvoicePage', 'Invoice could not be loaded', { bizId, status: result.status });
        return <LoadFailedNotice page />;
    }
    return <InvoicePrintClient initial={result.data as BillingInvoiceDetail} canReport={role === 'owner' || role === 'manager' || role === 'super_admin'} />;
}
