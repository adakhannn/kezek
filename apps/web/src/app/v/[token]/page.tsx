import type { Metadata } from 'next';

import { VisitClient } from './VisitClient';

import { getT } from '@/app/_components/i18n/server';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { logError } from '@/lib/log';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';
import { readVisitLink } from '@/lib/walkInQueue/visitLink';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Not indexed (robots.ts disallows /v too), and the key leaves the page with no link. */
export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return { title: `${t('queue.visit.title')} — Kelchi`, robots: { index: false, follow: false }, referrer: 'no-referrer' };
}

/** Where the QR of a visit leads (docs/WALK_IN_QUEUE.md §17). Opening it changes nothing: the visit is taken by a press. */
export default async function VisitPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const supabase = await createSupabaseServerClient();
    const { data } = await supabase.auth.getUser();
    const userId = data.user?.id ?? null;
    const state = await readVisitLink(getServiceClient(), token, userId).catch((error: unknown) => {
        logError('VisitPage', 'Failed to read the link of a visit', { error });
        return null;
    });
    if (!state) return <LoadFailedNotice page />;
    return <VisitClient key={userId ?? 'nobody'} token={token} initial={state} signedIn={userId !== null} />;
}
