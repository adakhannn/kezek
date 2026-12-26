import NewStaffPageClient from './NewStaffPageClient';

import { getT } from '@/app/_components/i18n/server';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { getBizContextForManagers } from '@/lib/authBiz';
import { readOwnStaffCard } from '@/lib/dashboardHomeData';
import { readCardBranches, type CardBranch } from '@/lib/newCardSetup';
import { getServiceClient } from '@/lib/supabaseService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type SearchParams = Promise<{ staff?: string | string[] }>;

/**
 * /dashboard/staff/new: add a master by name (no account), invite an account, or «Я сам работаю
 * мастером». With ?staff=<id> it invites an account to that existing card without an account.
 */
export default async function NewStaffPage({ searchParams }: { searchParams?: SearchParams }) {
    let branches: CardBranch[] = [];
    let bizName: string | null = null;
    let errorMessage: string | null = null;
    let loadFailed = false;
    let canAddSelfAsStaff = false;
    let linkStaff: { id: string; name: string } | null = null;
    const params = (await searchParams) ?? {};
    const linkId = typeof params.staff === 'string' ? params.staff : null;
    try {
        const { supabase, bizId, business, userId } = await getBizContextForManagers();
        bizName = business?.name ?? null;

        // FE-08: a failed read is an error, not "no branches".
        const read = await readCardBranches(supabase, bizId);
        loadFailed = read === null;
        branches = read ?? [];

        const admin = getServiceClient();
        if (linkId) {
            const { data: card } = await admin
                .from('staff')
                .select('id, full_name, user_id')
                .eq('id', linkId)
                .eq('biz_id', bizId)
                .maybeSingle();
            const row = card as { id: string; full_name: string; user_id: string | null } | null;
            if (row && !row.user_id) linkStaff = { id: row.id, name: row.full_name };
        }
        if (!linkStaff && business?.owner_id === userId) {
            canAddSelfAsStaff = (await readOwnStaffCard(admin, bizId, userId)) !== 'active';
        }
    } catch (e: unknown) {
        const t = await getT();
        errorMessage = e instanceof Error ? e.message : t('staff.new.errors.noAccess', 'Нет доступа');
    }
    if (errorMessage !== null) return <main className="p-6 text-[var(--status-danger-text)]">{errorMessage}</main>;
    if (loadFailed) return <LoadFailedNotice page />;
    return <NewStaffPageClient branches={branches} bizName={bizName} canAddSelfAsStaff={canAddSelfAsStaff} linkStaff={linkStaff} />;
}
