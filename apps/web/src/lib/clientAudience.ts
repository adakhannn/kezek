import { AUDIENCE_STORAGE_KEY, isAudienceChoice, sideOfChoice, type AudienceChoice, type ClientAudience } from '@shared-client/audience';
import { cookies } from 'next/headers';
import { cache } from 'react';

import { logWarn } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';
import { getViewer } from '@/lib/viewer';
import { getViewerAtHand } from '@/lib/viewerAtHand';

/**
 * «Для кого» on the server (docs/AUDIENCE_SPLIT.md). The side a client picked filters the catalog and
 * the business page; it is never a booking rule.
 *
 * Where the choice lives on the website:
 *   * a guest: the cookie kezek_audience (women | men | all), one year, written by the switch in the browser;
 *   * a signed-in client: profiles.audience with the same values, written by POST /api/profile/audience (the
 *     switch calls it too, so cookie and profile move together).
 * `all` is «Всем», chosen on purpose; nothing there means that nothing was chosen (B-098).
 * The merge on sign-in happens here, on the first server render of a page after sign-in: when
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

/**
 * What the viewer has chosen: the profile wins, else this browser. Any failure falls back to the cookie: the page then filters by what this browser
 * chose instead of failing. The side of the profile is known with the rest of what the header asks about the person (lib/viewer), so it costs no
 * question of its own.
 */
export const readAudienceChoice = cache(async (): Promise<AudienceChoice | null> => {
    const cookieChoice = await readAudienceCookie();
    const viewer = await getViewer();
    if (viewer.status !== 'signed-in') return cookieChoice;
    const { user, account } = viewer;
    if (account?.audience) return account.audience;
    // Of a profile that could not be read nobody knows whether it is empty.
    if (account && cookieChoice) {
        try {
            // Sign-in merge: the guest's choice fills an empty profile, never replaces one.
            const { error } = await getServiceClient()
                .from('profiles')
                .update({ audience: cookieChoice })
                .eq('id', user.id)
                .is('audience', null);
            if (error) throw error;
        } catch (error) {
            logWarn('ClientAudience', 'Could not copy the cookie choice into the profile', error);
        }
    }
    return cookieChoice;
});

/** The viewer's side for a server-rendered catalog page, without waiting when the browser remembers the person: ViewerMemory corrects it. */
export async function resolveViewerAudience(): Promise<ViewerAudience> {
    const { viewer, memory } = await getViewerAtHand();
    const choice = memory ? memory.audience ?? await readAudienceCookie() : await readAudienceChoice();
    return { audience: sideOfChoice(choice), signedIn: viewer.status === 'signed-in' };
}
