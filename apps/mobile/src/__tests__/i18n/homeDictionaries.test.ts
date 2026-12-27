/**
 * The home screen says the same as the website's home page: the texts are taken from there word by word, except the few that name what only
 * one of them has (docs/design/CLIENT_DESIGN_DIRECTION.md §5.1).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { homeEn } from '../../i18n/dictionaries/home.en';
import { homeKy } from '../../i18n/dictionaries/home.ky';
import { homeRu } from '../../i18n/dictionaries/home.ru';

const SITE_DIR = path.resolve(__dirname, '../../../../web/src/app/_components/i18n/dictionaries');
/** The app's own words: a booking there needs an account, on the website it does not. */
const OWN = ['home.lead', 'home.how.name.title', 'home.how.name.text'];

function siteTexts(locale: string): Record<string, string> {
    const source = readFileSync(path.join(SITE_DIR, `home.${locale}.ts`), 'utf8');
    const lines = source.matchAll(/^\s*'([^']+)':\s*'((?:[^'\\]|\\.)*)',?\s*$/gm);
    return Object.fromEntries([...lines].map(([, key, text]) => [key, text.replace(/\\(u[0-9a-f]{4}|.)/gi, (_all, code: string) => (
        code.length === 5 ? String.fromCharCode(Number.parseInt(code.slice(1), 16)) : code === 'n' ? '\n' : code
    ))]));
}

test.each([['ru', homeRu], ['ky', homeKy], ['en', homeEn]] as const)('%s: the words of the website', (locale, texts) => {
    const site = siteTexts(locale);
    const different = Object.entries(texts).filter(([key, text]) => site[key] !== text).map(([key]) => key);
    expect(different.sort()).toEqual([...OWN].sort());
});
