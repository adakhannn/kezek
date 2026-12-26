import { notFound } from 'next/navigation';

import { StaffPageHead } from '../../StaffPageHead';

import { getT } from '@/app/_components/i18n/server';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { BookingsToDecidePanel } from '@/components/dashboard/BookingsToDecidePanel';
import ScheduleEditor from '@/components/scheduling/ScheduleEditor';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { getBizContextForManagers } from '@/lib/authBiz';
import { loadDashboardStaffScheduleContext } from '@/lib/dashboardStaffReadService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function StaffSchedulePage({
    params,
}: {
    params: Promise<{ id: string }>;
}) {
    const { id } = await params;
    const { supabase, bizId, userId } = await getBizContextForManagers();

    // Staff and active branches; the same read serves
    // GET /api/dashboard/staff/[id]/schedule-context (the mobile app).
    const context = await loadDashboardStaffScheduleContext({ supabase, bizId, userId }, id);
    if (!context.ok) return context.reason === 'not_found' ? notFound() : <LoadFailedNotice page />;
    const { staff, branches: activeBranches } = context.data;
    const t = await getT();

    return (
        <main className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
            {/* Back goes to the team week (schedule step 5); the card is one tap away as well. */}
            <StaffPageHead back={{ href: '/dashboard/schedule', label: t('teamSchedule.back') }} title={t('staff.schedule.managerTitle')} note={staff.full_name}>
                <Link href={`/dashboard/staff/${staff.id}`} className={buttonStyles({ variant: 'outline' })}>{t('staff.schedule.card')}</Link>
            </StaffPageHead>

            <BookingsToDecidePanel bizId={String(bizId)} staffId={staff.id} />

            <ScheduleEditor staffId={staff.id} branches={activeBranches} homeBranchId={staff.branch_id} />
        </main>
    );
}
