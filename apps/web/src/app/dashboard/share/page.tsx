import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { ShareKit } from '@/components/share/ShareKit';
import { getBizContextForManagers } from '@/lib/authBiz';
import { loadShare } from '@/lib/shareTargets';
import { getServiceClient } from '@/lib/supabaseService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** «Как рассказать клиентам» of the owner. `?for=` is the branch or the master whose page led here. */
export default async function SharePage({ searchParams }: { searchParams: Promise<{ for?: string }> }) {
    const [{ bizId }, query] = await Promise.all([getBizContextForManagers(), searchParams]);
    const share = await loadShare(getServiceClient(), bizId);
    if (!share) return <LoadFailedNotice page />;
    return (
        <main className="mx-auto max-w-3xl p-4 sm:p-6">
            <ShareKit share={share} cabinet="owner" back="/dashboard" opened={query.for} />
        </main>
    );
}
