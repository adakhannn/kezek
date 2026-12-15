import * as SecureStore from 'expo-secure-store';

import { logWarn } from '../lib/log';
import { DEFAULT_LOCALE, isLocale, type Locale } from './locale';

/**
 * The app language somebody chose on this device. It belongs to that person: signing out moves it to
 * ACCOUNT_LOCALE_STORAGE_KEY, so the screen keeps the language and the next account does not get it.
 */
export const LOCALE_STORAGE_KEY = 'kezek_locale';

/**
 * The language of the account last signed in here, kept while nobody chose one on this device: the
 * next start opens in it at once. Not a choice, so it is never sent to a profile.
 */
export const ACCOUNT_LOCALE_STORAGE_KEY = 'kezek_locale_account';

/**
 * `${userId}:${locale}` of the choice a profile already has. It is not sent again, or it would undo a
 * language picked later on the website or another phone. A new choice removes it.
 */
export const SENT_LOCALE_STORAGE_KEY = 'kezek_locale_sent';

/**
 * The language chosen on this device, or null when none is: nothing valid is stored or the store
 * cannot be read. Unlike loadStoredLocale, a stored 'ru' and no choice differ.
 */
export async function readStoredLocale(key: string = LOCALE_STORAGE_KEY): Promise<Locale | null> {
    try {
        const value = await SecureStore.getItemAsync(key);
        return isLocale(value) ? value : null;
    } catch (error) {
        logWarn('i18n', 'Failed to read the stored language', error);
        return null;
    }
}

export async function readSentLocale(): Promise<string | null> {
    try {
        return await SecureStore.getItemAsync(SENT_LOCALE_STORAGE_KEY);
    } catch (error) {
        logWarn('i18n', 'Failed to read the sent language', error);
        return null;
    }
}

export async function saveSentLocale(pair: string): Promise<void> {
    try {
        await SecureStore.setItemAsync(SENT_LOCALE_STORAGE_KEY, pair);
    } catch (error) {
        logWarn('i18n', 'Failed to store the sent language', error);
    }
}

export async function removeStoredLocale(key: string): Promise<void> {
    try {
        await SecureStore.deleteItemAsync(key);
    } catch (error) {
        logWarn('i18n', 'Failed to remove the stored language', error);
    }
}

/** The stored language, or Russian when nothing valid is stored or the store cannot be read. */
export async function loadStoredLocale(): Promise<Locale> {
    return (await readStoredLocale()) ?? DEFAULT_LOCALE;
}

/** Saves the language; a failure is logged and the app keeps the language for this run. */
export async function saveStoredLocale(locale: Locale, key: string = LOCALE_STORAGE_KEY): Promise<void> {
    try {
        await SecureStore.setItemAsync(key, locale);
    } catch (error) {
        logWarn('i18n', 'Failed to store the language', error);
    }
}
