import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { MyQueueClient } from './MyQueueClient';

import { getT } from '@/app/_components/i18n/server';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';

export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return { title: `${t('queue.client.ticket.title')} — Kelchi` };
}

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** «Моя очередь» (docs/WALK_IN_QUEUE.md §11); ?entry= opens that ticket. */
export default async function MyQueuePage({ searchParams }: { searchParams: Promise<{ entry?: string | string[] }> }) {
    const supabase = await createSupabaseServerClient();
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user?.id) redirect(`/auth/sign-in?redirect=${encodeURIComponent('/cabinet/queue')}`);
    const { entry } = await searchParams;
    return <MyQueueClient entryId={typeof entry === 'string' ? entry : null} />;
}
