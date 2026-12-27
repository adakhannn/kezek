import { HELP_LABELS } from '@shared-client/help';

import { en as appEn } from '../../../../mobile/src/i18n/dictionaries/en';
import { ky as appKy } from '../../../../mobile/src/i18n/dictionaries/ky';
import { ru as appRu } from '../../../../mobile/src/i18n/dictionaries/ru';

import { en } from '@/app/_components/i18n/dictionaries/en';
import { ky } from '@/app/_components/i18n/dictionaries/ky';
import { ru } from '@/app/_components/i18n/dictionaries/ru';

/*
 * The help (docs/HELP.md) names a button by its dictionary key. A key that left the dictionaries of the site or of the
 * app means that the button was removed or replaced: change the guide in packages/shared-client/src/help*.ts with it.
 */
const PLACES: Record<'site' | 'app', Record<string, Record<string, string>>> = { site: { ru, ky, en }, app: { ru: appRu, ky: appKy, en: appEn } };

it.each(['site', 'app'] as const)('every button the help names on the %s has its words in three languages', (place) => {
    const problems: string[] = [];
    for (const [name, keys] of Object.entries(HELP_LABELS as Record<string, { site?: string; app?: string }>)) {
        const key = keys[place];
        if (!key) continue;
        for (const [locale, dictionary] of Object.entries(PLACES[place])) {
            const text = dictionary[key];
            // A text with a {value} inside would be shown as it is: the help has nothing to put there.
            if (!text || /\{\w+\}/.test(text)) problems.push(`${locale}: ${name} → ${key} = ${text}`);
        }
    }
    expect(problems).toEqual([]);
});
