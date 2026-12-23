import { notFound } from 'next/navigation';

import StaffSchedulePageClient from './StaffSchedulePageClient';

import { getT } from '@/app/_components/i18n/server';
import { BookingsToDecidePanel } from '@/components/dashboard/BookingsToDecidePanel';
import ScheduleEditor from '@/components/scheduling/ScheduleEditor';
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
    const { supabase, bizId, business, userId } = await getBizContextForManagers();

    // Staff and active branches; the same read serves
    // GET /api/dashboard/staff/[id]/schedule-context (the mobile app).
    const context = await loadDashboardStaffScheduleContext({ supabase, bizId, userId }, id);
    if (!context.ok) {
        if (context.reason === 'not_found') return notFound();
        const t = await getT();
        return (
            <main className="p-6 text-[var(--status-danger-text)]">
                {context.stage === 'branches'
                    ? t('staff.schedule.error.branches', 'Ошибка филиалов:')
                    : t('staff.schedule.error', 'Ошибка:')} {context.message}
            </main>
        );
    }
    const { staff, branches: activeBranches } = context.data;

    // данные бизнеса для контекста
    const bizName = business?.name ?? null;
    const bizCity = business?.city ?? null;

    return (
        <main className="mx-auto max-w-6xl px-3 sm:px-4 lg:px-6 xl:px-8 py-4 sm:py-6 lg:py-8 space-y-4 sm:space-y-6">
            <StaffSchedulePageClient
                staffName={staff.full_name}
                bizName={bizName}
                bizCity={bizCity}
            />

            <BookingsToDecidePanel bizId={String(bizId)} staffId={staff.id} />

            <ScheduleEditor staffId={staff.id} branches={activeBranches} homeBranchId={staff.branch_id} />
        </main>
    );
}
