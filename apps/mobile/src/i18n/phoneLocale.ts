import { getLocales } from 'expo-localization';

import { logWarn } from '../lib/log';
import { isLocale, type Locale } from './locale';

/** The first of the phone's languages the app speaks, or null when it speaks none of them. */
export function readPhoneLocale(): Locale | null {
    try {
        for (const { languageCode } of getLocales()) {
            if (isLocale(languageCode)) return languageCode;
        }
    } catch (error) {
        logWarn('i18n', 'Failed to read the phone languages', error);
    }
    return null;
}
