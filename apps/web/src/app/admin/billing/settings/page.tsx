import type { Metadata } from 'next';

import { AdminBillingSettingsClient } from './AdminBillingSettingsClient';

import { getT } from '@/app/_components/i18n/server';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return { title: t('adminBilling.meta.settingsTitle', 'Настройки тарифов — админка Kelchi') };
}

/** Super admin: billing settings, plan catalog, promo codes, launch and export. */
export default function AdminBillingSettingsPage() {
    return <AdminBillingSettingsClient />;
}
