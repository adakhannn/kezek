import { reportsEn } from '../../i18n/dictionaries/reports.en';
import { reportsKy } from '../../i18n/dictionaries/reports.ky';
import { reportsRu } from '../../i18n/dictionaries/reports.ru';
import { en } from '../../i18n/dictionaries/en';
import { ky } from '../../i18n/dictionaries/ky';
import { ru } from '../../i18n/dictionaries/ru';

const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

describe('«Отчёты» dictionaries', () => {
    test('ru, ky and en have the same keys and placeholders, nothing left untranslated', () => {
        const keys = Object.keys(reportsRu).sort();
        expect(Object.keys(reportsKy).sort()).toEqual(keys);
        expect(Object.keys(reportsEn).sort()).toEqual(keys);
        for (const key of keys as (keyof typeof reportsRu)[]) {
            expect([key, placeholders(reportsKy[key])]).toEqual([key, placeholders(reportsRu[key])]);
            expect([key, placeholders(reportsEn[key])]).toEqual([key, placeholders(reportsRu[key])]);
            expect([key, /[а-яё]/i.test(reportsEn[key])]).toEqual([key, false]);
        }
    });

    test('the section is called «Отчёты» everywhere, the old analytics keys are gone', () => {
        expect(ru['ops.menu.reports']).toBe('Отчёты');
        expect(ky['ops.menu.reports']).toBe('Отчёттор');
        expect(en['ops.menu.reports']).toBe('Reports');
        expect(reportsKy['reports.title']).toBe('Отчёттор');
        for (const dictionary of [ru, ky, en]) {
            expect(Object.keys(dictionary).filter((key) => key.startsWith('ops.analytics.') || key === 'ops.menu.analytics')).toEqual([]);
        }
    });
});
