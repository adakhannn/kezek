import type { Metadata } from 'next';

import { PhoneClient } from './PhoneClient';

import { getT } from '@/app/_components/i18n/server';
import { logError } from '@/lib/log';
import type { PhoneState } from '@/lib/reception/doorTypes';
import { readPhoneState } from '@/lib/reception/phoneHttp';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Not indexed (robots.ts disallows /q too), and the code leaves the page with no link. */
export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return { title: `${t('queue.client.join')} — Kelchi`, robots: { index: false, follow: false }, referrer: 'no-referrer' };
}

/** Where the QR of the salon's tablet leads (docs/RECEPTION_DESK.md). Opening it changes nothing: a tablet opens by a press only. */
export default async function DeskPhonePage({ params }: { params: Promise<{ code: string }> }) {
    const { code } = await params;
    const supabase = await createSupabaseServerClient();
    const { data } = await supabase.auth.getUser();
    let first: PhoneState | null = null;
    try {
        first = await readPhoneState(code, data.user?.id ?? null) ?? { status: 'off' };
    } catch (error) {
        // The page asks again by itself.
        logError('DeskPhone', 'Failed to read what the tablet offers', { error });
    }
    // Another person on the same phone starts the page afresh.
    return <PhoneClient key={data.user?.id ?? 'nobody'} code={code} first={first} signedIn={Boolean(data.user)} />;
}
