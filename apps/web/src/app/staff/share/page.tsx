import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { ShareKit } from '@/components/share/ShareKit';
import { getStaffPageContext } from '@/lib/authBiz';
import { loadShare } from '@/lib/shareTargets';
import { getServiceClient } from '@/lib/supabaseService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** «Как рассказать клиентам» of a master: their own link and nobody else's. */
export default async function StaffSharePage() {
    // The layout shows sign-in, the business chooser or the error; the page renders nothing then.
    const context = await getStaffPageContext();
    if (!context) return null;
    const share = await loadShare(getServiceClient(), context.bizId, { staffId: context.staffId });
    if (!share) return <LoadFailedNotice page />;
    return (
        <main className="mx-auto max-w-3xl p-4 sm:p-6">
            <ShareKit share={share} cabinet="master" back="/staff" />
        </main>
    );
}
