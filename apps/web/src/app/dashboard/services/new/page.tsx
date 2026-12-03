// apps/web/src/app/dashboard/services/new/page.tsx  (или твой путь)

import { toBusinessAudience } from '@shared-client/audience';

import NewServicePageClient from './NewServicePageClient';

import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { getBizContextForManagers } from '@/lib/authBiz';
import { logError } from '@/lib/log';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function NewServicePage() {
    const { supabase, bizId } = await getBizContextForManagers();

    const [{ data: branches, error }, { data: bizRow, error: bizError }] = await Promise.all([
        supabase
            .from('branches')
            .select('id,name')
            .eq('biz_id', bizId)
            .eq('is_active', true)
            .order('name'),
        // «Для кого услуга» is asked only when the salon is for everyone (docs/AUDIENCE_SPLIT.md).
        supabase.from('businesses').select('audience').eq('id', bizId).maybeSingle(),
    ]);

    // FE-08: a failed read is an error, not "no branches".
    if (error || bizError) {
        logError('NewServicePage', 'Failed to load branches', { bizId, error: error ?? bizError });
        return <LoadFailedNotice page />;
    }

    return (
        <NewServicePageClient branches={branches || []} businessAudience={toBusinessAudience(bizRow?.audience)} />
    );
}
