import { PackagesClosing } from '@/app/_components/sections/SectionOff';
import { SectionGate } from '@/app/dashboard/components/SectionGate';
import { PackageUsesTab } from '@/app/dashboard/visit-packages/PackageUsesTab';
import SoldPackagesListClient from '@/app/dashboard/visit-packages/SoldPackagesListClient';
import VisitPackagesPageClient from '@/app/dashboard/visit-packages/VisitPackagesPageClient';
import { getBizContextForManagers } from '@/lib/authBiz';
import { canEditSections, loadSectionStates, readSectionObligations } from '@/lib/sections/businessSections';
import { getServiceClient } from '@/lib/supabaseService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function VisitPackagesPage() {
    const context = await getBizContextForManagers();
    if ((await loadSectionStates(context.bizId)).visit_packages === 'closing') {
        // Switched off while clients still have visits: only the sold packages, with their refunds (docs/BUSINESS_SECTIONS.md).
        const [obligations, canEdit] = await Promise.all([readSectionObligations(getServiceClient(), context.bizId), canEditSections(context)]);
        return (
            <div className="space-y-4 px-3 py-4 sm:space-y-6 sm:px-4 sm:py-6 lg:px-8 lg:py-8">
                <PackagesClosing packages={obligations?.packages ?? null} ownerBizId={canEdit ? context.bizId : undefined} />
                <SoldPackagesListClient />
                <PackageUsesTab />
            </div>
        );
    }
    return <SectionGate section="visit_packages" ownPadding><VisitPackagesPageClient /></SectionGate>;
}
