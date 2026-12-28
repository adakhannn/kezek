import type { Metadata } from 'next';

import { BillingPageClient } from './BillingPageClient';

import { getT } from '@/app/_components/i18n/server';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { getBizContextForManagers } from '@/lib/authBiz';
import { loadBillingOverview } from '@/lib/billing/billingDashboardService';
import type { BillingOverview } from '@/lib/billing/billingTypes';
import { logError } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return { title: t('billing.meta.title', 'Тариф и оплата — Kelchi') };
}

/** «Тариф и оплата»: the same data as GET /api/dashboard/billing, read by the same service. */
export default async function DashboardBillingPage() {
    const { userId, bizId, access } = await getBizContextForManagers();
    const result = await loadBillingOverview(getServiceClient(), bizId, userId, access);
    if (!result.ok) {
        logError('DashboardBillingPage', 'Billing overview could not be loaded', { bizId, status: result.status });
        return <LoadFailedNotice page />;
    }
    // The key: another business's plan never stays on screen under this one's id.
    return <BillingPageClient key={bizId} bizId={bizId} initial={result.data as unknown as BillingOverview} />;
}
