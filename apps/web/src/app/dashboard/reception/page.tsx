import { redirect } from 'next/navigation';

import { ReceptionPageClient } from './ReceptionPageClient';

import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { deskDay } from '@/lib/administrator/deskDay';
import { getBizContextForManagers } from '@/lib/authBiz';
import { loadDeskDay, loadDeskOverview } from '@/lib/reception/pageData';
import { todayStringInTz } from '@/lib/time';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** «Ресепшен» of the owner (docs/RECEPTION_DESK.md): who is with whom now, how the day went, the tablets and the people. */
export default async function Page({ searchParams }: { searchParams?: Promise<{ branch?: string | string[]; day?: string | string[] }> }) {
    const [{ bizId, userId, business }, query] = await Promise.all([getBizContextForManagers(), searchParams]);
    const overview = await loadDeskOverview(bizId, userId);
    // Not the owner, or a business without the reception, also after the business was switched on this page.
    if (!overview) redirect('/dashboard');
    if (overview === 'failed') return <LoadFailedNotice page />;

    const timeZone = business?.tz ?? 'Asia/Bishkek';
    const today = todayStringInTz(timeZone);
    const [askedBranch, askedDay] = [query?.branch, query?.day].map((value) => (Array.isArray(value) ? value[0] : value));
    const branch = overview.branches.find(({ id }) => id === askedBranch)?.id ?? overview.branches[0]?.id ?? null;
    const day = deskDay(askedDay, today);
    const wanted = day < today ? day : null;
    return (
        <ReceptionPageClient
            bizId={bizId}
            overview={overview}
            timeZone={timeZone}
            today={today}
            first={{ branch, wanted, day: branch ? await loadDeskDay(bizId, branch, wanted, userId) : null }}
        />
    );
}
