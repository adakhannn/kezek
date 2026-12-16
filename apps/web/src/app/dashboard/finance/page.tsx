import FinancePageClient from './FinancePageClient';

import { FinanceGate } from '@/app/dashboard/components/SectionGate';
import { getBizContextForManagers } from '@/lib/authBiz';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function AllStaffFinancePage({ searchParams }: { searchParams: Promise<{ past?: string | string[] }> }) {
    const { business } = await getBizContextForManagers();

    const bizName = business?.name ?? null;
    const bizCity = business?.city ?? null;

    return (
        <FinanceGate past={(await searchParams).past} pastHref="/dashboard/finance?past=1">
            <FinancePageClient bizName={bizName} bizCity={bizCity} />
        </FinanceGate>
    );
}

