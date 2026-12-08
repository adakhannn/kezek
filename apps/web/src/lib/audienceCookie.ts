import { AUDIENCE_STORAGE_KEY, isClientAudience, type ClientAudience } from '@shared-client/audience';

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
 * Saves the side for one year; 'all' saves «Всем» (everything is shown and the first-visit question is
 * not asked again); null removes the cookie (everything is shown, the question comes back).
 */
export function writeAudienceCookie(value: ClientAudience | 'all' | null): void {
    if (typeof document === 'undefined') return;
    try {
        document.cookie = value
            ? `${AUDIENCE_STORAGE_KEY}=${value}; path=/; max-age=${MAX_AGE_SECONDS}; SameSite=Lax`
            : `${AUDIENCE_STORAGE_KEY}=; path=/; max-age=0; SameSite=Lax`;
    } catch {
        // ignore
    }
}
