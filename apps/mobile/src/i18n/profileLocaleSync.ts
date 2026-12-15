import { apiRequest } from '../lib/api';
import { logDebug } from '../lib/log';
import { supabase } from '../lib/supabase';
import { isLocale, type Locale } from './locale';

/** The language saved in the profile: null when it has none, undefined when it cannot be read. */
export async function readProfileLocale(userId: string): Promise<Locale | null | undefined> {
    try {
        const { data, error } = await supabase.from('profiles').select('preferred_locale').eq('id', userId).maybeSingle();
        if (error || !data) return undefined;
        const value = (data as { preferred_locale?: unknown }).preferred_locale;
        return isLocale(value) ? value : null;
    } catch (error) {
        logDebug('i18n', 'Failed to read the profile language', { error });
        return undefined;
    }
}

/**
 * Saves the app language as profiles.preferred_locale, the language of the user's notifications,
 * via POST /api/profile/locale with the session's Bearer token (FE-10). Signed out, nothing is
 * sent. It never throws, and a failure only costs the notification language. Returns the user whose
 * profile got it, or null.
 */
export async function saveProfileLocale(locale: Locale): Promise<string | null> {
    try {
        const {
            data: { session },
        } = await supabase.auth.getSession();
        if (!session?.access_token) return null;
        await apiRequest('/profile/locale', {
            method: 'POST',
            body: JSON.stringify({ locale }),
        });
        return session.user.id;
    } catch (error) {
        logDebug('i18n', 'Failed to save the profile language', { error });
        return null;
    }
}
