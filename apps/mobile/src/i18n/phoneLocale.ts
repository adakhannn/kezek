import { requireOptionalNativeModule } from 'expo';

import { logWarn } from '../lib/log';
import { isLocale, type Locale } from './locale';

/**
 * The first of the phone's languages the app speaks, or null when it speaks none of them.
 *
 * A build made before expo-localization was added has no native part, and the package throws while it
 * loads. A try around require() is not enough: Metro reports an error thrown by a lazily loaded module
 * as fatal before the catch runs. So the native part is looked up first.
 */
export function readPhoneLocale(): Locale | null {
    try {
        if (!requireOptionalNativeModule('ExpoLocalization')) return null;
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { getLocales } = require('expo-localization') as typeof import('expo-localization');
        for (const { languageCode } of getLocales()) {
            if (isLocale(languageCode)) return languageCode;
        }
    } catch (error) {
        logWarn('i18n', 'Failed to read the phone languages', error);
    }
    return null;
}
