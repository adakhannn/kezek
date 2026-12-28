import { sectionVisible } from '@shared-client/sections';

import { DashboardHomeClient } from './components/DashboardHomeClient';

import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { getBizContextForManagers } from '@/lib/authBiz';
import { loadDashboardHomeData } from '@/lib/dashboardHomeData';
import { loadSectionStates } from '@/lib/sections/businessSections';
import { getServiceClient } from '@/lib/supabaseService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function DashboardHome() {
    const context = await getBizContextForManagers();
    // The mobile app reads the same numbers from GET /api/dashboard/overview.
    // The checklist reads hours, schedules and the owner's channels with the service client (after the manager check).
    const [data, sections] = await Promise.all([loadDashboardHomeData(context, getServiceClient()), loadSectionStates(context.bizId)]);
    if (!data) {
        return <LoadFailedNotice page />;
    }

    return (
        <DashboardHomeClient
            bizId={context.bizId}
            staffApplications={data.staffApplications}
            bizName={data.bizName}
            bizCity={data.bizCity}
            formattedDate={data.formattedDate}
            timezone={data.timezone}
            bookingsToday={data.bookingsToday}
            staffActive={data.staffActive}
            servicesActive={data.servicesActive}
            branchesCount={data.branchesCount}
            needOnboarding={data.needOnboarding}
            launchChecklist={data.launchChecklist}
            hadClients={data.hadClients}
            bookingLink={data.bookingLink}
            inCatalog={data.inCatalog}
            canAddSelfAsStaff={data.canAddSelfAsStaff}
            ratingScore={data.ratingScore}
            ratingConfigScope={data.ratingConfigScope}
            ratingWeights={data.ratingWeights}
            workIndexOpen={data.workIndexOpen}
            reviewRequests={data.reviewRequests}
            favoritesTotal={data.favoritesTotal}
            kezekMonth={data.kezekMonth}
            reportsVisible={sectionVisible(sections, 'reports')}
        />
    );
}
