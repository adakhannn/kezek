import { after, NextResponse } from 'next/server';

import { getLocalAuthPublicOrigin } from '@/lib/localAuthPublicOrigin';
import { logWarn } from '@/lib/log';
import { createSignInClient } from '@/lib/signInClient';
import { signInDestination } from '@/lib/signInDestination';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';
import { syncNotificationEmailsFromUser } from '@/lib/userNotificationEmailService';

export const dynamic = 'force-dynamic';

/** Back from Google: the code becomes a session, and the person goes straight to their cabinet or to the page they came from. */
export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const origin = getLocalAuthPublicOrigin(request.url);
    const refuse = (error: string) => {
        const url = new URL('/auth/sign-in', origin);
        url.searchParams.set('error', error);
        return NextResponse.redirect(url);
    };

    const code = searchParams.get('code');
    if (!code) return refuse('no_code');
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) return refuse('oauth_config_error');

    const { supabase, keepSession } = await createSignInClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) return refuse('oauth_exchange_failed');

    const target = await signInDestination(supabase, data.user.id, searchParams.get('next'));
    const rememberAddresses = async () => {
        try {
            await syncNotificationEmailsFromUser(createSupabaseAdminClient(), data.user);
        } catch (syncError) {
            logWarn('GoogleAuth', 'Failed to sync notification emails', syncError);
        }
    };
    // «Профиль» lists the addresses, and who has just linked Google looks for the new one there. Nobody else waits for them.
    if (target.startsWith('/cabinet/profile')) await rememberAddresses();
    else after(rememberAddresses);

    return keepSession(NextResponse.redirect(new URL(target, origin)));
}
