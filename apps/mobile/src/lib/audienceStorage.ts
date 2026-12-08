import * as SecureStore from 'expo-secure-store';
import { AUDIENCE_STORAGE_KEY, isClientAudience, type ClientAudience } from '@shared-client/audience';

import { apiRequest } from './api';
import { logDebug, logWarn } from './log';
import { supabase } from './supabase';

/**
 * «Для кого» (docs/AUDIENCE_SPLIT.md): where the app keeps the side a client picked. The device keeps
 * it in SecureStore under the website cookie's name (kezek_audience), so it outlives sign-out like the
 * language; a signed-in client also has it in profiles.audience.
 */

/** What the device keeps: a side, or `all` for «Всем» (the first-visit question is answered, no filter). */
export type StoredAudienceChoice = ClientAudience | 'all';

/** The choice stored on this device, or null when none is stored or the store cannot be read. */
export async function readStoredAudienceChoice(): Promise<StoredAudienceChoice | null> {
    try {
        const value = await SecureStore.getItemAsync(AUDIENCE_STORAGE_KEY);
        return isClientAudience(value) || value === 'all' ? value : null;
    } catch (error) {
        logWarn('Audience', 'Failed to read the stored audience', error);
        return null;
    }
}

/** The side chosen on this device, or null when none (or «Всем») is stored. */
export async function readStoredAudience(): Promise<ClientAudience | null> {
    const value = await readStoredAudienceChoice();
    return value === 'all' ? null : value;
}

/** Stores the choice (`all` = «Всем»); a failure is logged and the app keeps it for this run. */
export async function saveStoredAudience(value: StoredAudienceChoice): Promise<void> {
    try {
        await SecureStore.setItemAsync(AUDIENCE_STORAGE_KEY, value);
    } catch (error) {
        logWarn('Audience', 'Failed to store the audience', error);
    }
}

/**
 * Saves the side in the profile (POST /api/profile/audience with the Bearer token); null = «Всем», as
 * the website sends it. Signed out, nothing is sent and the result is true. False: the request failed.
 */
export async function saveProfileAudience(value: ClientAudience | null): Promise<boolean> {
    try {
        const {
            data: { session },
        } = await supabase.auth.getSession();
        if (!session?.access_token) return true;
        await apiRequest('/profile/audience', {
            method: 'POST',
            body: JSON.stringify({ audience: value }),
        });
        return true;
    } catch (error) {
        logDebug('Audience', 'Failed to save the audience in the profile', { error });
        return false;
    }
}

/**
 * The profile's side: a value, null when the profile has none, undefined when it cannot be read
 * (then the device choice stays and nothing is written).
 */
export async function readProfileAudience(userId: string): Promise<ClientAudience | null | undefined> {
    try {
        const { data, error } = await supabase.from('profiles').select('audience').eq('id', userId).maybeSingle();
        if (error || !data) return undefined;
        const value = (data as { audience?: unknown }).audience;
        return isClientAudience(value) ? value : null;
    } catch (error) {
        logDebug('Audience', 'Failed to read the profile audience', { error });
        return undefined;
    }
}

/**
 * The sign-in merge, as on the website: a profile with a choice wins and is returned (the device then
 * follows it); an empty profile gets the device's choice and null is returned.
 */
export async function syncAudienceWithProfile(
    userId: string,
    deviceChoice: ClientAudience | null,
): Promise<ClientAudience | null> {
    const profile = await readProfileAudience(userId);
    if (profile) return profile;
    if (profile === null && deviceChoice) await saveProfileAudience(deviceChoice);
    return null;
}
