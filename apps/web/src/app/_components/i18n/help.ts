// Server-only texts of /help (docs/HELP.md). They stay out of the client dictionaries like the legal ones: the guides are
// long, and no other page needs them.
import { helpGuide, helpTexts, type HelpRole, type HelpView } from '@shared-client/help';

import type { I18nKey } from './dictionaries';
import { helpEn } from './dictionaries/help.en';
import { helpKy } from './dictionaries/help.ky';
import { helpRu } from './dictionaries/help.ru';
import { getServerLocale, getT } from './server';

export type HelpKey = keyof typeof helpRu;
type Locale = Awaited<ReturnType<typeof getServerLocale>>;

const DICTIONARIES: Record<Locale, Readonly<Record<HelpKey, string>>> = { ru: helpRu, ky: helpKy, en: helpEn };

/** The help in the language of the request; the names of buttons come from the site's own dictionaries. */
export async function getHelp() {
    const locale = await getServerLocale();
    const dictionary = DICTIONARIES[locale];
    const site = getT(locale);
    return {
        locale,
        t: (key: HelpKey): string => dictionary[key],
        titleOf: (role: HelpRole): string => helpTexts(locale)[role].title,
        guide: (role: HelpRole): HelpView => helpGuide(role, locale, 'site', (key) => site(key as I18nKey)),
    };
}
