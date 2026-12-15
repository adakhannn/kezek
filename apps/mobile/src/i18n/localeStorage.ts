import * as SecureStore from 'expo-secure-store';

import { logWarn } from '../lib/log';
import { isLocale, type Locale } from './locale';

/**
 * The app language somebody chose on this device. It belongs to that person: signing out moves it to
 * ACCOUNT_LOCALE_STORAGE_KEY, so the screen keeps the language and the next account does not get it.
 *
 * The value is a LocaleChoice as JSON. Older builds stored the bare language ('ky'): it has no known
 * owner, so the next person who signs in claims it, as before.
 */
export const LOCALE_STORAGE_KEY = 'kezek_locale';

/**
 * The language of the account last signed in here, kept while nobody chose one on this device: the
 * next start opens in it at once. Not a choice, so it is never sent to a profile.
 */
export const ACCOUNT_LOCALE_STORAGE_KEY = 'kezek_locale_account';

export type LocaleChoice = {
    locale: Locale;
    /** The user who picked it; null when picked signed out and not claimed by a sign-in yet. */
    owner: string | null;
    /** The profile has it: it is not sent again, or it would undo a language picked later elsewhere. */
    sent: boolean;
};

function parseChoice(value: string | null): LocaleChoice | null {
    if (isLocale(value)) return { locale: value, owner: null, sent: false };
    if (!value?.startsWith('{')) return null;
    const choice = JSON.parse(value) as Partial<LocaleChoice>;
    if (!isLocale(choice.locale)) return null;
    const owner = typeof choice.owner === 'string' ? choice.owner : null;
    return { locale: choice.locale, owner, sent: owner !== null && choice.sent === true };
}

/** The choice made on this device, or null when there is none or the store cannot be read. */
export async function readStoredChoice(): Promise<LocaleChoice | null> {
    try {
        return parseChoice(await SecureStore.getItemAsync(LOCALE_STORAGE_KEY));
    } catch (error) {
        logWarn('i18n', 'Failed to read the stored language', error);
        return null;
    }
}

export async function saveStoredChoice(choice: LocaleChoice): Promise<void> {
    try {
        await SecureStore.setItemAsync(LOCALE_STORAGE_KEY, JSON.stringify(choice));
    } catch (error) {
        logWarn('i18n', 'Failed to store the language', error);
    }
}

export async function removeStoredChoice(): Promise<void> {
    try {
        await SecureStore.deleteItemAsync(LOCALE_STORAGE_KEY);
    } catch (error) {
        logWarn('i18n', 'Failed to remove the stored language', error);
    }
}

/** The language of the account last signed in here, or null. */
export async function readAccountLocale(): Promise<Locale | null> {
    try {
        const value = await SecureStore.getItemAsync(ACCOUNT_LOCALE_STORAGE_KEY);
        return isLocale(value) ? value : null;
    } catch (error) {
        logWarn('i18n', 'Failed to read the account language', error);
        return null;
    }
}

export async function saveAccountLocale(locale: Locale): Promise<void> {
    try {
        await SecureStore.setItemAsync(ACCOUNT_LOCALE_STORAGE_KEY, locale);
    } catch (error) {
        logWarn('i18n', 'Failed to store the account language', error);
    }
}
