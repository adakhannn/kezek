/**
 * Promotions fix pack R9: the client texts of promotions (conditions, the booking confirmation block,
 * the owner warning, the discount labels) are the same on the site and in the app, in ru, ky and en.
 * The site keeps them in its own promotion.{ru,ky,en}.ts with the same keys.
 */
import fs from 'fs';
import path from 'path';

import { promotionEn } from '../../i18n/dictionaries/promotion.en';
import { promotionKy } from '../../i18n/dictionaries/promotion.ky';
import { promotionRu } from '../../i18n/dictionaries/promotion.ru';
import { createTranslate } from '../../i18n/translate';

const SITE_DIR = path.resolve(__dirname, '../../../../web/src/app/_components/i18n/dictionaries');

/** The keys the fix pack fixes (FIX_SPEC R9–R11). */
const CONTRACT_KEYS = [
    'promotion.condition.freeAfterN', 'promotion.condition.firstVisit', 'promotion.confirm.title', 'promotion.confirm.note',
    'promotion.confirm.guest', 'promotion.typeUnavailable', 'promotion.changeWarning', 'promotion.discount.card',
    'promotion.discount.promotion',
];

/** The exported object of a site dictionary file: `export const x = { 'key': 'text', ... }`. */
function readSiteDictionary(locale: 'ru' | 'ky' | 'en'): Record<string, string> {
    const source = fs.readFileSync(path.join(SITE_DIR, `promotion.${locale}.ts`), 'utf8');
    const entries: Record<string, string> = {};
    const pattern = /^\s*'([^']+)':\s*'((?:[^'\\]|\\.)*)',?\s*$/gm;
    for (const match of source.matchAll(pattern)) entries[match[1]] = match[2].replace(/\\(.)/g, '$1');
    return entries;
}

test('the app has every contract key in ru, ky and en, with the wording of the spec', () => {
    for (const dictionary of [promotionRu, promotionKy, promotionEn] as Record<string, string>[]) {
        expect(Object.keys(dictionary).sort()).toEqual([...CONTRACT_KEYS].sort());
    }
    expect(createTranslate('ru')('promotion.condition.freeAfterN', { n: 5 })).toBe('Каждый 5-й визит в этом филиале — бесплатно');
    expect(createTranslate('ky')('promotion.condition.freeAfterN', { n: 5 })).toBe('Бул филиалдагы ар бир 5-келүү — акысыз');
    expect(createTranslate('en')('promotion.condition.freeAfterN', { n: 5 })).toBe('Every visit number 5 at this branch is free');
    for (const text of Object.values(promotionEn)) expect(text).not.toMatch(/[а-яё]/i);
});

test('the site has the same keys and texts (promotion.*), in ru, ky and en', () => {
    expect(readSiteDictionary('ru')).toEqual(promotionRu);
    expect(readSiteDictionary('ky')).toEqual(promotionKy);
    expect(readSiteDictionary('en')).toEqual(promotionEn);
});
