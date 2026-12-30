import { AUDIENCE_STORAGE_KEY, isClientAudience, type AudienceChoice, type ClientAudience } from '@shared-client/audience';

import { writeLastingCookie } from './lastingCookies';

const MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

/** The guest's catalog side from the kezek_audience cookie (browser only). */
export function readAudienceCookie(): ClientAudience | null {
    if (typeof document === 'undefined') return null;
    try {
        for (const part of document.cookie.split(';')) {
            const [name, value] = part.trim().split('=');
            if (name === AUDIENCE_STORAGE_KEY) {
                const decoded = decodeURIComponent(value ?? '');
                return isClientAudience(decoded) ? decoded : null;
            }
        }
    } catch {
        // ignore
    }
    return null;
}

/**
 * Saves the choice for one year: a side, or 'all' for «Всем»; null removes the cookie, as if nothing had been chosen.
 */
export function writeAudienceCookie(value: AudienceChoice | null): void {
    if (typeof document === 'undefined') return;
    try {
        writeLastingCookie(AUDIENCE_STORAGE_KEY, value ?? '', value ? MAX_AGE_SECONDS : 0);
    } catch {
        // ignore
    }
}
