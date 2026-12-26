import { toBusinessAudience } from '@shared-client/audience';

import NewServicePageClient from './NewServicePageClient';

import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { getBizContextForManagers } from '@/lib/authBiz';
import { logError } from '@/lib/log';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function NewServicePage() {
    const { supabase, bizId } = await getBizContextForManagers();

    const [{ data: branches, error }, { data: bizRow, error: bizError }, { data: masters, error: mastersError }] = await Promise.all([
        supabase
            .from('branches')
            .select('id,name')
            .eq('biz_id', bizId)
            .eq('is_active', true)
            .order('name'),
        // «Для кого услуга» is asked only when the salon is for everyone (docs/AUDIENCE_SPLIT.md).
        supabase.from('businesses').select('audience').eq('id', bizId).maybeSingle(),
        supabase.from('staff').select('id,full_name,branch_id').eq('biz_id', bizId).eq('is_active', true).order('full_name'),
    ]);

    // FE-08: a failed read is an error, not "no branches".
    if (error || bizError || mastersError) {
        logError('NewServicePage', 'Failed to load branches', { bizId, error: error ?? bizError ?? mastersError });
        return <LoadFailedNotice page />;
    }

    return (
        <NewServicePageClient
            branches={branches || []}
            masters={(masters ?? []).map((master) => ({ id: master.id, name: master.full_name, branch_id: master.branch_id }))}
            businessAudience={toBusinessAudience(bizRow?.audience)}
        />
    );
}
