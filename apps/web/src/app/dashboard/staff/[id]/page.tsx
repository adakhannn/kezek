import { isUuid } from '@shared-client/validation';
import { notFound } from 'next/navigation';

import StaffDetailPageClient from './StaffDetailPageClient';

import { getServerLocale } from '@/app/_components/i18n/server';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { MasterQr } from '@/components/share/MasterQr';
import { getBizContextForManagers } from '@/lib/authBiz';
import { loadDashboardStaffDetail } from '@/lib/dashboardStaffReadService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function Page({
    params,
}: {
    params: Promise<{ id: string }>;
}) {
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const { supabase, bizId, business, userId } = await getBizContextForManagers();

    // Staff card, branches, reviews and rating config; the same read serves
    // GET /api/dashboard/staff/[id] (the mobile app).
    const detail = await loadDashboardStaffDetail({ supabase, bizId, userId, tz: business?.tz, locale: await getServerLocale() }, id);
    if (!detail.ok) {
        return detail.reason === 'not_found' ? notFound() : <LoadFailedNotice page />;
    }

    return (
        <StaffDetailPageClient
            staff={detail.data.staff}
            branches={detail.data.branches}
            reviews={detail.data.reviews}
            ratingScore={detail.data.ratingScore}
            // Audit P2: «Индекс работы» only with a branch in an open ranking city.
            ratingWeights={detail.data.workIndexOpen ? detail.data.ratingWeights : null}
            walkIn={detail.data.walkIn}
            hasSchedule={detail.data.hasSchedule}
            access={detail.data.access}
            bizName={business?.name ?? null}
            qr={<MasterQr bizId={bizId} staffId={id} />}
        />
    );
}
