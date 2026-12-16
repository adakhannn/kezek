import SupplyRoundClient from './SupplyRoundClient';

import { getT } from '@/app/_components/i18n/server';
import { SectionGate } from '@/app/dashboard/components/SectionGate';
import { EmptyState } from '@/components/ui/EmptyState';
import { suppliesEnabled } from '@/lib/supplies/suppliesConfig';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** One finished purchase of the history: what was bought, moved on and removed. */
export default async function SupplyRoundPage({ params }: { params: Promise<{ roundId: string }> }) {
    const t = await getT();
    const { roundId } = await params;
    return (
        <main className="mx-auto max-w-4xl space-y-6 px-4 py-6 lg:px-8 lg:py-8">
            {suppliesEnabled()
                ? <SectionGate section="supplies"><SupplyRoundClient roundId={roundId} /></SectionGate>
                : <EmptyState title={t('supplies.unavailableTitle')} description={t('supplies.unavailableMessage')} />}
        </main>
    );
}
