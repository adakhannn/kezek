import type { Metadata } from 'next';

import { AdminBillingListClient } from './AdminBillingListClient';

import { getT } from '@/app/_components/i18n/server';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return { title: t('adminBilling.meta.title', 'Тарифы — админка Kelchi') };
}

/** Super admin: subscriptions and payments to confirm (the admin layout checks the role; the API again). */
export default function AdminBillingPage() {
    return <AdminBillingListClient />;
}
