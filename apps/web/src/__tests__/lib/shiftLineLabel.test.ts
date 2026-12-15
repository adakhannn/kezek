import { financeEn } from '@/app/_components/i18n/dictionaries/finance.en';
import { financeKy } from '@/app/_components/i18n/dictionaries/finance.ky';
import { financeRu } from '@/app/_components/i18n/dictionaries/finance.ru';
import { shiftLineBenefitLabel } from '@/lib/finance/shiftLineLabel';

const dictionaries = { ru: financeRu, ky: financeKy, en: financeEn } as const;
const tFor = (locale: keyof typeof dictionaries) => (key: string, fallback: string) =>
    (dictionaries[locale] as Record<string, string>)[key] ?? fallback;
const ru = tFor('ru');

describe('the benefit note under a shift line (visit packages fix pack)', () => {
    test('a club card names its plan as sold', () => {
        expect(shiftLineBenefitLabel({ discountAmount: 100, benefitKind: 'discount_card', benefitName: 'Золотая' }, 'ru', ru))
            .toBe('Скидка по клубной карте «Золотая»: 100 сом — оплачивает бизнес');
    });

    test('a prepaid visit: the plan, and the visit value when the line also has other services', () => {
        const line = { discountAmount: 0, benefitKind: 'prepaid' as const, benefitName: '5 стрижек', packageAmount: 800 };
        expect(shiftLineBenefitLabel({ ...line, serviceAmount: 800 }, 'ru', ru)).toBe('Визит по пакету «5 стрижек»');
        expect(shiftLineBenefitLabel({ ...line, serviceAmount: 5800 }, 'ru', ru)).toBe('Визит по пакету «5 стрижек»: 800 сом');
    });

    test('the plan name follows the UI language, falling back to Russian', () => {
        const line = { discountAmount: 50, benefitKind: 'discount_card' as const, benefitName: 'Карта', benefitNameKy: 'Карта KY', benefitNameEn: null };
        expect(shiftLineBenefitLabel(line, 'ky', tFor('ky'))).toContain('Карта KY');
        expect(shiftLineBenefitLabel(line, 'en', tFor('en'))).toContain('«Карта»');
    });

    test('older servers: discount_source alone still says card or promotion; no benefit is no note', () => {
        expect(shiftLineBenefitLabel({ discountAmount: 100, discountSource: 'package' }, 'ru', ru)).toBe('Скидка по карте: 100 сом — оплачивает бизнес');
        expect(shiftLineBenefitLabel({ discountAmount: 100, discountSource: 'promotion' }, 'ru', ru)).toBe('Скидка по акции: 100 сом — оплачивает бизнес');
        expect(shiftLineBenefitLabel({ discountAmount: 100, benefitKind: 'promotion', benefitName: 'Happy hour' }, 'ru', ru))
            .toBe('Скидка по акции: 100 сом — оплачивает бизнес');
        expect(shiftLineBenefitLabel({ discountAmount: 0 }, 'ru', ru)).toBeNull();
    });
});
