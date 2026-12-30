import { AUDIENCE_STORAGE_KEY, isAudienceChoice, sideOfChoice, type AudienceChoice, type ClientAudience } from '@shared-client/audience';
import { cookies } from 'next/headers';
import { unstable_rethrow } from 'next/navigation';

import { getUserAndReadAhead } from '@/lib/callerAhead';
import { logWarn } from '@/lib/log';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * «Для кого» on the server (docs/AUDIENCE_SPLIT.md). The side a client picked filters the catalog and
 * the business page; it is never a booking rule.
 *
 * Where the choice lives on the website:
 *   * a guest: the cookie kezek_audience (women | men | all), one year, written by the switch in the browser;
 *   * a signed-in client: profiles.audience with the same values, written by POST /api/profile/audience (the
 *     switch calls it too, so cookie and profile move together).
 * `all` is «Всем», chosen on purpose; nothing there means that nothing was chosen (B-098).
 * The merge on sign-in happens here, on the first server render of a catalog page after sign-in: when
 * the profile has no choice and the cookie has one, the cookie value is written into the empty profile
 * (a conditional update, so a choice made meanwhile elsewhere is never overwritten). When the profile
 * already has a choice, the profile wins. Doing it on render needs no sign-in hook for every login path
 * (password, OTP, OAuth, Telegram) and repeats harmlessly until it succeeds.
 */

export const AUDIENCE_COOKIE = AUDIENCE_STORAGE_KEY;

export type ViewerAudience = {
    /** The side to filter by; null = «Всем» or not chosen, everything is shown. */
    audience: ClientAudience | null;
    /** Whether the viewer is signed in (the switch then also saves to the profile). */
    signedIn: boolean;
};

async function readAudienceCookie(): Promise<AudienceChoice | null> {
    try {
        const value = (await cookies()).get(AUDIENCE_COOKIE)?.value;
        return isAudienceChoice(value) ? value : null;
    } catch {
        return null;
    }
}

const readProfileChoice = async (userId: string) => getServiceClient().from('profiles').select('audience').eq('id', userId).maybeSingle();

/**
 * The viewer's side for a server-rendered catalog page. Any failure falls back to the cookie: the page
 * then filters by what this browser chose instead of failing. The lists of the page wait for the side, so
 * the profile is read together with the check of who this is.
 */
export async function resolveViewerAudience(): Promise<ViewerAudience> {
    const cookieChoice = await readAudienceCookie();
    let userId: string | null = null;
    let profile: Awaited<ReturnType<typeof readProfileChoice>> | null = null;
    try {
        const { data, ahead } = await getUserAndReadAhead(await createSupabaseServerClient(), readProfileChoice);
        userId = data.user?.id ?? null;
        profile = ahead;
    } catch (error) {
        unstable_rethrow(error); // Next.js: cookies read during a prerender
        logWarn('ClientAudience', 'Could not read the session; using the cookie choice', error);
        return { audience: sideOfChoice(cookieChoice), signedIn: false };
    }
    if (!userId) return { audience: sideOfChoice(cookieChoice), signedIn: false };

    try {
        const { data, error } = profile ?? await readProfileChoice(userId);
        if (error) throw error;
        const profileChoice = data?.audience;
        if (isAudienceChoice(profileChoice)) return { audience: sideOfChoice(profileChoice), signedIn: true };
        if (data && cookieChoice) {
            // Sign-in merge: the guest's choice fills an empty profile, never replaces one.
            const { error: updateError } = await getServiceClient()
                .from('profiles')
                .update({ audience: cookieChoice })
                .eq('id', userId)
                .is('audience', null);
            if (updateError) logWarn('ClientAudience', 'Could not copy the cookie choice into the profile', updateError);
        }
    } catch (error) {
        logWarn('ClientAudience', 'Could not read the profile choice; using the cookie', error);
    }
    return { audience: sideOfChoice(cookieChoice), signedIn: true };
}
