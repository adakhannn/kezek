import StaffSuppliesClient from './StaffSuppliesClient';

import { getT } from '@/app/_components/i18n/server';
import { EmptyState } from '@/components/ui/EmptyState';
import { suppliesEnabled } from '@/lib/supplies/suppliesConfig';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * «Закупки» of the staff cabinet (supplies SPEC §2, §7). The layout has already resolved the master's card;
 * with SUPPLIES_ENABLED off the page is a calm «пока недоступно», and the nav item is hidden.
 */
export default async function StaffSuppliesPage() {
    const t = await getT();
    return (
        <main className="mx-auto max-w-3xl space-y-6 px-4 py-6 lg:px-8 lg:py-8">
            <h1 className="text-2xl font-semibold text-[var(--text-primary)]">{t('supplies.title')}</h1>
            {suppliesEnabled()
                ? <StaffSuppliesClient />
                : <EmptyState title={t('supplies.unavailableTitle')} description={t('supplies.unavailableMessage')} />}
        </main>
    );
}
