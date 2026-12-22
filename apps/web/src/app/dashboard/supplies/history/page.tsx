
import SuppliesHistoryClient from './SuppliesHistoryClient';

import { getT } from '@/app/_components/i18n/server';
import { SectionGate } from '@/app/dashboard/components/SectionGate';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { suppliesEnabled } from '@/lib/supplies/suppliesConfig';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** «История закупок» of one branch (`?branchId=`), newest first, 20 per page. */
export default async function SuppliesHistoryPage({ searchParams }: { searchParams: Promise<{ branchId?: string }> }) {
    const t = await getT();
    const { branchId } = await searchParams;
    const branch = branchId && UUID.test(branchId) ? branchId : null;
    return (
        <main className="mx-auto max-w-4xl space-y-6 px-4 py-6 lg:px-8 lg:py-8">
            <div className="space-y-2">
                <Link href={branch ? `/dashboard/supplies?branchId=${branch}` : '/dashboard/supplies'} className="text-sm font-semibold text-[var(--accent-text)]">
                    ← {t('manageSupplies.backToList')}
                </Link>
                <h1 className="text-2xl font-semibold text-[var(--text-primary)]">{t('manageSupplies.history')}</h1>
            </div>
            {!suppliesEnabled()
                ? <EmptyState title={t('supplies.unavailableTitle')} description={t('supplies.unavailableMessage')} />
                : (
                    <SectionGate section="supplies">
                        {branch
                            ? <SuppliesHistoryClient branchId={branch} />
                            : <EmptyState title={t('manageSupplies.historyEmptyTitle')} description={t('manageSupplies.historyEmptyMessage')} />}
                    </SectionGate>
                )}
        </main>
    );
}
