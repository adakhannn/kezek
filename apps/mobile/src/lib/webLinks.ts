import type { HelpRole } from '@shared-client/help';
import { Linking } from 'react-native';

import { getRequestLocale } from '../i18n/locale';
import { apiRequest } from './api';
import { getMobileApiUrl } from './apiUrl';

type WebHandoffResponse = { ok: true; url: string };

/** Only the web app's handoff page may be opened, whatever the response says. */
export function isWebHandoffUrl(value: unknown): value is string {
    if (typeof value !== 'string') return false;
    try {
        const url = new URL(value);
        return (url.protocol === 'https:' || (__DEV__ && url.protocol === 'http:')) && url.pathname === '/auth/handoff';
    } catch {
        return false;
    }
}

/**
 * Opens `next` on the website in the browser, signed in as the app's user.
 *
 * A one-time code instead of the app's own tokens: nothing long-lived lands in browser history,
 * and the browser gets an independent session rather than sharing (and rotating away) the app's
 * refresh token. Throws when the code cannot be issued or the URL is not the handoff page.
 */
export async function openWebAsCurrentUser(next: string): Promise<void> {
    const response = await apiRequest<WebHandoffResponse>('/auth/web-handoff', {
        method: 'POST',
        body: JSON.stringify({ next }),
    });
    if (!isWebHandoffUrl(response?.url)) {
        throw new Error('Invalid web handoff URL');
    }
    await Linking.openURL(response.url);
}

/** A public page of the website, e.g. `/privacy`, in the app's language. */
export function webPageUrl(path: '/privacy' | '/terms' | '/data-deletion' | '/business' | `/help/${HelpRole}`): string {
    return `${getMobileApiUrl()}${path}?lang=${getRequestLocale()}`;
}

/** A file of the website, e.g. a presentation of the guides. */
export function webFileUrl(path: `/slides/${string}`): string {
    return `${getMobileApiUrl()}${path}`;
}

/** The visit as a calendar file, the website's «Добавить в календарь»: the phone offers to add it to its calendar. */
export function bookingCalendarUrl(bookingId: string): string {
    return `${getMobileApiUrl()}/api/bookings/${encodeURIComponent(bookingId)}/calendar`;
}

/** The web profile: Yandex linking, whose OAuth state lives in a browser cookie, runs there. */
export const PROFILE_WEB_PATH = '/cabinet/profile';

/**
 * The web profile row where Telegram is linked with the login widget (C12): the app's fallback
 * when the server has the bot link switched off.
 */
export const TELEGRAM_LINK_WEB_PATH = '/cabinet/profile#telegram-connection';
