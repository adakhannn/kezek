import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { AdminBusinessBillingClient } from './AdminBusinessBillingClient';

import { getT } from '@/app/_components/i18n/server';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return { title: t('adminBilling.meta.cardTitle', 'Тариф бизнеса — админка Kelchi') };
}

/** Super admin: the billing card of one business (GET /admin/api/billing/businesses/[bizId]). */
export default async function AdminBusinessBillingPage({ params }: { params: Promise<{ bizId: string }> }) {
    const { bizId } = await params;
    if (!UUID.test(bizId)) notFound();
    return <AdminBusinessBillingClient bizId={bizId} />;
}
