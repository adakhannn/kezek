import type { Metadata } from 'next';

import { MasterInviteClient } from './MasterInviteClient';

import { getT } from '@/app/_components/i18n/server';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Not indexed (robots.ts disallows /invite too). Messengers show this title under the link; the token stays with the person who opened it. */
export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return { title: `${t('cabinet.staffLink.title')} — Kezek`, robots: { index: false, follow: false }, referrer: 'no-referrer' };
}

/** The one-time link by which a master takes the card the business made for them (docs/api/STAFF_AND_FINANCE.md). The token is after «#». */
export default async function MasterInvitePage() {
    const supabase = await createSupabaseServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    return <MasterInviteClient key={user?.id ?? ''} signedIn={Boolean(user)} />;
}
