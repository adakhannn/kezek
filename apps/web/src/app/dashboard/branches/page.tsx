// apps/web/src/app/dashboard/branches/page.tsx  (или ваш путь)
import BranchesListClient from '@/app/dashboard/branches/BranchesListClient';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { getBizContextForManagers } from '@/lib/authBiz';
import { readPlanAccess } from '@/lib/billing/planAccess';
import { logError } from '@/lib/log';
import { canAddBranches } from '@/lib/managerAccess';
import { getServiceClient } from '@/lib/supabaseService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Branch = {
    id: string;
    name: string;
    address: string | null;
    is_active: boolean | null;
};

export default async function BranchesListPage() {
    const context = await getBizContextForManagers();
    const { supabase, bizId, business } = context;
    const [{ data: branches, error }, plan, mayAdd] = await Promise.all([
        supabase
            .from('branches')
            .select('id,name,address,is_active')
            .eq('biz_id', bizId)
            .order('name'),
        readPlanAccess(getServiceClient(), bizId),
        canAddBranches(context),
    ]);

    // The effective limit: the plan's after launch, at least the manual one (private.business_branch_limit).
    const branchLimit = plan?.limits.branches ?? business?.branch_limit ?? 1;
    const canCreateBranch = mayAdd && (branches?.length ?? 0) < branchLimit;

    if (error) {
        logError('DashboardBranchesPage', 'Failed to load branches', { error });
        return <LoadFailedNotice page />;
    }

    return (
        <BranchesListClient
            branches={(branches ?? []) as Branch[]}
            canCreateBranch={canCreateBranch}
            businessSlug={business?.slug || null}
            businessName={business?.name || null}
            branchLimit={branchLimit}
        />
    );
}
