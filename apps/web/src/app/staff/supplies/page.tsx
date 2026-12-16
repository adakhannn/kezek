import StaffSuppliesClient from './StaffSuppliesClient';

import { getT } from '@/app/_components/i18n/server';
import { SectionOff } from '@/app/_components/sections/SectionOff';
import { EmptyState } from '@/components/ui/EmptyState';
import { getStaffContext } from '@/lib/authBiz';
import { loadSectionStates } from '@/lib/sections/businessSections';
import { suppliesEnabled } from '@/lib/supplies/suppliesConfig';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * «Закупки» of the staff cabinet (supplies SPEC §2, §7). The layout has already resolved the master's card;
 * with SUPPLIES_ENABLED off the page is a calm «пока недоступно», with the section switched off by the owner it says so
 * (docs/BUSINESS_SECTIONS.md); the nav item is hidden in both cases.
 */
export default async function StaffSuppliesPage() {
    const t = await getT();
    const off = suppliesEnabled() && (await loadSectionStates((await getStaffContext()).bizId)).supplies === 'off';
    return (
        <main className="mx-auto max-w-3xl space-y-6 px-4 py-6 lg:px-8 lg:py-8">
            <h1 className="text-2xl font-semibold text-[var(--text-primary)]">{t('supplies.title')}</h1>
            {off
                ? <SectionOff section="supplies" />
                : suppliesEnabled()
                    ? <StaffSuppliesClient />
                    : <EmptyState title={t('supplies.unavailableTitle')} description={t('supplies.unavailableMessage')} />}
        </main>
    );
}
