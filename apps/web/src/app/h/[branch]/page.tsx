import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { HallClient } from './HallClient';

import { getT } from '@/app/_components/i18n/server';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { loadHall } from '@/lib/hallPage';
import { logError } from '@/lib/log';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The page of the place is for the search engines; this one is for those who stand in its hall. */
export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return { title: `${t('queue.hall.title')} — Kelchi`, robots: { index: false, follow: false } };
}

/** Where the QR that hangs in the hall of a branch leads (docs/WALK_IN_QUEUE.md §17): «Сейчас» or «На время». */
export default async function HallPage({ params }: { params: Promise<{ branch: string }> }) {
    const { branch } = await params;
    const supabase = await createSupabaseServerClient();
    const [{ data }, hall] = await Promise.all([
        supabase.auth.getUser(),
        loadHall(branch).catch((error: unknown) => {
            logError('HallPage', 'Failed to read the place of a hall QR', { branch, error });
            return 'failed' as const;
        }),
    ]);
    if (hall === 'failed') return <LoadFailedNotice page />;
    if (!hall) notFound();
    return <HallClient hall={hall} signedIn={Boolean(data.user)} />;
}
