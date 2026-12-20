import { en } from '../../i18n/dictionaries/en';
import { ky } from '../../i18n/dictionaries/ky';
import { ru } from '../../i18n/dictionaries/ru';

/*
 * What the client pays for services (docs/FINANCE_RULES.md) is said in plain words on every money screen (audit U18):
 * «выручка» in Russian, «түшкөн акча» in Kyrgyz, «revenue» in English. The accountant's «оборот» / «жүгүртүү» / «turnover»
 * and the older Kyrgyz «айлануу» are gone.
 */
describe('One plain word for the salon revenue', () => {
    const keys = Object.keys(ru) as (keyof typeof ru)[];

    test('no text says «оборот», «жүгүртүү», «айлануу» or «turnover»', () => {
        expect(keys.filter((key) => /(^|[^а-яё])оборот/i.test(ru[key]))).toEqual([]);
        expect(keys.filter((key) => /(^|[^а-яөүң])(жүгүртүү|айлануу)/i.test(ky[key]))).toEqual([]);
        expect(keys.filter((key) => /turnover/i.test(en[key].replace(/\{turnover\}/g, '')))).toEqual([]);
    });

    test('every revenue figure is «Выручка» / «түшкөн акча» / «revenue»', () => {
        const figures = keys.filter((key) => /turnover/i.test(key));
        expect(figures.length).toBeGreaterThan(3);
        for (const key of figures) {
            expect(ru[key]).toMatch(/выручка/i);
            expect(ky[key]).toMatch(/түшкөн акча/i);
            expect(en[key]).toMatch(/revenue/i);
        }
    });
});
