import ManageSuppliesClient from './ManageSuppliesClient';

import { getT } from '@/app/_components/i18n/server';
import { SectionGate } from '@/app/dashboard/components/SectionGate';
import { EmptyState } from '@/components/ui/EmptyState';
import { suppliesEnabled } from '@/lib/supplies/suppliesConfig';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * «Закупки» of the business dashboard (supplies SPEC §2–§3, §7). The layout has already checked the owner /
 * admin / manager; with SUPPLIES_ENABLED off the page is a calm «пока недоступно», and the nav item is hidden.
 * `?branchId=` opens a branch (the history page links back with it).
 */
export default async function SuppliesPage({ searchParams }: { searchParams: Promise<{ branchId?: string }> }) {
    const t = await getT();
    const { branchId } = await searchParams;
    return (
        <main className="mx-auto max-w-4xl space-y-6 px-4 py-6 lg:px-8 lg:py-8">
            <h1 className="text-2xl font-semibold text-[var(--text-primary)]">{t('manageSupplies.title')}</h1>
            {suppliesEnabled()
                ? <SectionGate section="supplies"><ManageSuppliesClient initialBranchId={branchId && UUID.test(branchId) ? branchId : null} /></SectionGate>
                : <EmptyState title={t('supplies.unavailableTitle')} description={t('supplies.unavailableMessage')} />}
        </main>
    );
}
