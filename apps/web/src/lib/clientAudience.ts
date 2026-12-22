import { AUDIENCE_STORAGE_KEY, isClientAudience, type ClientAudience } from '@shared-client/audience';
import { cookies } from 'next/headers';
import { unstable_rethrow } from 'next/navigation';

import { logWarn } from '@/lib/log';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * «Для кого» on the server (docs/AUDIENCE_SPLIT.md). The side a client picked filters the catalog and
 * the business page; it is never a booking rule.
 *
 * Where the choice lives on the website:
 *   * a guest: the cookie kezek_audience (women | men), one year, written by the switch in the browser;
 *   * a signed-in client: profiles.audience, written by POST /api/profile/audience (the switch calls it
 *     too, so cookie and profile move together).
 * The merge on sign-in happens here, on the first server render of a catalog page after sign-in: when
 * the profile has no choice and the cookie has one, the cookie value is written into the empty profile
 * (a conditional update, so a choice made meanwhile elsewhere is never overwritten). When the profile
 * already has a choice, the profile wins. Doing it on render needs no sign-in hook for every login path
 * (password, OTP, OAuth, Telegram) and repeats harmlessly until it succeeds.
 */

export const AUDIENCE_COOKIE = AUDIENCE_STORAGE_KEY;

export type ViewerAudience = {
    /** The side to filter by; null = not chosen, everything is shown. */
    audience: ClientAudience | null;
    /** Whether the viewer is signed in (the switch then also saves to the profile). */
    signedIn: boolean;
    /**
     * Whether the viewer has answered «Кому подбираем салоны?»: a side, or «Всем» (the cookie value
     * `all`, direction C home). False shows the first-visit question.
     */
    asked: boolean;
};

/** The cookie: a side, `all` («Всем», chosen on purpose) or nothing. */
async function readAudienceCookie(): Promise<ClientAudience | 'all' | null> {
    try {
        const value = (await cookies()).get(AUDIENCE_COOKIE)?.value;
        return isClientAudience(value) || value === 'all' ? value : null;
    } catch {
        return null;
    }
}

/**
 * The viewer's side for a server-rendered catalog page. Any failure falls back to the cookie: the page
 * then filters by what this browser chose instead of failing.
 */
export async function resolveViewerAudience(): Promise<ViewerAudience> {
    const cookieValue = await readAudienceCookie();
    const cookieAudience = cookieValue === 'all' ? null : cookieValue;
    const cookieAsked = cookieValue !== null;
    let userId: string | null = null;
    try {
        const supabase = await createSupabaseServerClient();
        const { data } = await supabase.auth.getUser();
        userId = data.user?.id ?? null;
    } catch (error) {
        unstable_rethrow(error); // Next.js: cookies read during a prerender
        logWarn('ClientAudience', 'Could not read the session; using the cookie choice', error);
        return { audience: cookieAudience, signedIn: false, asked: cookieAsked };
    }
    if (!userId) return { audience: cookieAudience, signedIn: false, asked: cookieAsked };

    try {
        const admin = getServiceClient();
        const { data, error } = await admin.from('profiles').select('audience').eq('id', userId).maybeSingle();
        if (error) throw error;
        const profileAudience = data?.audience;
        if (isClientAudience(profileAudience)) return { audience: profileAudience, signedIn: true, asked: true };
        if (data && cookieAudience) {
            // Sign-in merge: the guest's choice fills an empty profile, never replaces one.
            const { error: updateError } = await admin
                .from('profiles')
                .update({ audience: cookieAudience })
                .eq('id', userId)
                .is('audience', null);
            if (updateError) logWarn('ClientAudience', 'Could not copy the cookie choice into the profile', updateError);
        }
    } catch (error) {
        logWarn('ClientAudience', 'Could not read the profile choice; using the cookie', error);
    }
    return { audience: cookieAudience, signedIn: true, asked: cookieAsked };
}
