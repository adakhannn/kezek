import { notFound } from 'next/navigation';

import StaffFinanceStatsPageClient from './StaffFinanceStatsPageClient';

import { FinanceGate } from '@/app/dashboard/components/SectionGate';
import { getBizContextForManagers } from '@/lib/authBiz';
import { checkResourceBelongsToBiz } from '@/lib/dbHelpers';
import { logError, logDebug } from '@/lib/log';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function StaffFinanceStatsPage({
    params,
    searchParams,
}: {
    params: Promise<{ id: string }>;
    searchParams: Promise<{ past?: string | string[] }>;
}) {
    const { id } = await params;
    let fullName: string | null;
    try {
        const { supabase, bizId } = await getBizContextForManagers();

        // Проверяем, что сотрудник принадлежит этому бизнесу (общий хелпер)
        const staffResult = await checkResourceBelongsToBiz<{ id: string; biz_id: string | number | null; full_name: string | null }>(
            supabase,
            'staff',
            id,
            bizId,
            'id, biz_id, full_name'
        );

        if (staffResult.error || !staffResult.data) {
            if (staffResult.error === 'Resource not found') {
                logDebug('StaffFinanceStatsPage', 'Staff not found', { staffId: id, bizId });
            } else {
                logError('StaffFinanceStatsPage', 'Staff business check failed', { staffId: id, bizId, error: staffResult.error });
            }
            return notFound();
        }

        fullName = staffResult.data.full_name;

    } catch (e) {
        if (e instanceof Error && e.message !== 'NO_BIZ_ACCESS' && e.message !== 'UNAUTHORIZED') {
            logError('StaffFinanceStatsPage', 'Unexpected error', e);
        }
        throw e;
    }
    return (
        <FinanceGate past={(await searchParams).past} pastHref={`/dashboard/staff/${id}/finance/stats?past=1`}>
            <StaffFinanceStatsPageClient id={id} fullName={fullName} />
        </FinanceGate>
    );
}
