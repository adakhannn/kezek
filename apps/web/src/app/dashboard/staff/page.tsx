import StaffPageClient from './StaffPageClient';

import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { loadOwnerAdministrators } from '@/lib/administrator/ownerBlock';
import { getBizContextForManagers } from '@/lib/authBiz';
import { loadDashboardStaffList } from '@/lib/dashboardStaffReadService';
import { loadDeskInMenu } from '@/lib/reception/pageData';
import { loadStaffApplicationSummary } from '@/lib/staffApplicationSummary';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export default async function Page({
                                       // ВАЖНО: в проекте searchParams это Promise<...>
                                       searchParams,
                                   }: {
    searchParams?: Promise<{ dismissed?: string | string[] }>;
}) {
    const { supabase, bizId, business, userId, access } = await getBizContextForManagers();

    // распаковываем и нормализуем dismissed
    const sp = (searchParams ? await searchParams : undefined) ?? {};
    const dismissedParam = Array.isArray(sp.dismissed) ? sp.dismissed[0] : sp.dismissed;
    const showDismissed = dismissedParam === '1';

    // The same read serves GET /api/dashboard/staff (the mobile app).
    const [list, staffApplications, administrators, reception] = await Promise.all([
        loadDashboardStaffList({ supabase, bizId, tz: business?.tz }),
        loadStaffApplicationSummary(bizId, access),
        loadOwnerAdministrators({ bizId, userId, access }),
        loadDeskInMenu(bizId, access),
    ]);
    if (!list.ok) {
        return <LoadFailedNotice page />;
    }

    return (
        <StaffPageClient
            staffApplications={staffApplications}
            initialRows={list.data.rows}
            pendingInvitationStaffIds={list.data.pendingInvitationStaffIds}
            showDismissed={showDismissed}
            administrators={administrators && { ...administrators, timeZone: business?.tz ?? 'Asia/Bishkek' }}
            reception={reception}
        />
    );
}
