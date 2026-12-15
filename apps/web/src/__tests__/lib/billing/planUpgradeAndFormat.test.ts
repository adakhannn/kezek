import { ru } from '@/app/_components/i18n/dictionaries/ru';
import { bishkekToday, daysUntil, formatBillingDay, formatSomNumber, formatTyiyn, planDisplayName, taxWording } from '@/lib/billing/billingFormat';
import { featureLabel, planLabel, planUpgradeFromPayload, planUpgradeMessage } from '@/lib/billing/planUpgrade';

const t = (key: string, fallback?: string) => ru[key] ?? fallback ?? key;
const plain = (text: string) => text.replace(/[  ]/g, ' ');

describe('planUpgradeFromPayload', () => {
    test('reads the staff limit answer (409 plan_limit)', () => {
        const info = planUpgradeFromPayload({
            ok: false, error: 'plan_limit', message: 'x',
            details: { code: 'STAFF_LIMIT_REACHED', active: 5, limit: 5, plan: 'studio', upgrade_to: 'salon' },
        });
        expect(info).toEqual({ kind: 'staff_limit', active: 5, limit: 5, plan: 'studio', upgradeTo: 'salon' });
        expect(planUpgradeMessage(info!, t)).toBe('На тарифе «Студия» можно до 5 активных мастеров. Перейдите на тариф «Команда» или отключите мастера.');
    });

    test('reads the feature answer (403 plan_feature_required)', () => {
        const info = planUpgradeFromPayload({ ok: false, error: 'plan_feature_required', details: { feature: 'visit_packages', required_plan: 'salon', plan: 'studio' } });
        expect(info).toEqual({ kind: 'feature', feature: 'visit_packages', requiredPlan: 'salon', plan: 'studio' });
        expect(planUpgradeMessage(info!, t)).toBe('«Пакеты визитов (продажа клиентам)» доступно на тарифе «Команда» и выше.');
    });

    test('is null for any other answer', () => {
        expect(planUpgradeFromPayload({ ok: false, error: 'validation' })).toBeNull();
        expect(planUpgradeFromPayload({ ok: true })).toBeNull();
        expect(planUpgradeFromPayload(null)).toBeNull();
        expect(planUpgradeFromPayload('text')).toBeNull();
    });

    test('generic texts when details are missing', () => {
        expect(planUpgradeMessage({ kind: 'staff_limit', limit: null, active: null, plan: null, upgradeTo: null }, t))
            .toBe('Достигнут лимит активных мастеров вашего тарифа. Смените тариф или отключите мастера.');
        expect(planUpgradeMessage({ kind: 'feature', feature: null, requiredPlan: null, plan: null }, t)).toBe('«Этот раздел» недоступно на вашем тарифе.');
        expect(planLabel('custom', t)).toBe('custom');
        expect(featureLabel('custom', t)).toBe('custom');
    });
});

describe('billing formatting', () => {
    test('som from tyiyn: two decimals only when there are tyiyn', () => {
        expect(plain(formatSomNumber(99000, 'ru'))).toBe('990');
        expect(plain(formatSomNumber(249000, 'ru'))).toBe('2 490');
        expect(plain(formatSomNumber(12345, 'ru'))).toBe('123,45');
        expect(formatSomNumber(12340, 'en')).toBe('123.40');
        expect(formatSomNumber(2490000, 'en')).toBe('24,900');
        expect(plain(formatTyiyn(99000, 'ru', t))).toBe('990 сом');
    });

    test('plan names follow the UI language', () => {
        const plan = { code: 'network', name_ru: 'Сеть', name_ky: 'Тармак', name_en: 'Network' };
        expect(planDisplayName(plan, 'ky')).toBe('Тармак');
        expect(planDisplayName(plan, 'en')).toBe('Network');
        expect(planDisplayName(null, 'ru', 'salon')).toBe('salon');
    });

    test('tax wording of the tax profile', () => {
        expect(taxWording({ mode: 'none', vat_percent: null, sales_tax_percent: null }, t)).toBe('НДС не облагается');
        expect(taxWording({ mode: 'vat_included', vat_percent: 12, sales_tax_percent: 2 }, t)).toBe('Цена включает НДС 12 % и НсП 2 %');
        expect(taxWording(null, t)).toBe('НДС не облагается');
    });

    test('days left count a started day', () => {
        const now = Date.parse('2026-12-02T10:00:00Z');
        expect(daysUntil('2026-12-05T09:00:00Z', now)).toBe(3);
        expect(daysUntil('2026-12-01T00:00:00Z', now)).toBe(0);
        expect(daysUntil(null, now)).toBe(0);
    });

    test('Bishkek calendar days', () => {
        expect(bishkekToday(new Date('2026-12-02T20:00:00Z'))).toBe('2026-12-03');
        expect(formatBillingDay('2026-12-02', 'ru')).toMatch(/^2 декабря 2026/);
    });
});
