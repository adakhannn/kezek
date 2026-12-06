import { ky } from '../../i18n/dictionaries/ky';
import { ru } from '../../i18n/dictionaries/ru';

/*
 * «Оборот» (docs/FINANCE_RULES.md: what the client pays for services) is one Kyrgyz word on every
 * screen: «Жүгүртүү». «Айлануу» was used on some screens for the same figure.
 */
describe('Kyrgyz word for «Оборот»', () => {
    const entries = Object.entries(ky) as [keyof typeof ru, string][];

    test('no Kyrgyz text says «Айлануу»', () => {
        expect(entries.filter(([, value]) => /(^|[^а-яөүң])айлануу/i.test(value)).map(([key]) => key)).toEqual([]);
    });

    test('every text whose Russian says «Оборот» uses «Жүгүртүү» in Kyrgyz', () => {
        const turnover = entries.filter(([key]) => /(^|[^а-яё])оборот/i.test(ru[key]));
        expect(turnover.length).toBeGreaterThan(3);
        expect(turnover.filter(([, value]) => !/жүгүртүү/i.test(value)).map(([key]) => key)).toEqual([]);
    });
});
