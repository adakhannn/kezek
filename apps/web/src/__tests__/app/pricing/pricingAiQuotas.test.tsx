/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';

import { en } from '@/app/_components/i18n/dictionaries/en';
import { ky } from '@/app/_components/i18n/dictionaries/ky';
import { ru } from '@/app/_components/i18n/dictionaries/ru';
import PricingPage from '@/app/pricing/page';
import { aiCountText, aiPlanLines } from '@/lib/billing/aiQuotaText';
import { readPublicPlanCatalog, type PublicPlanCatalog } from '@/lib/billing/publicCatalog';

/*
 * The two AI features in the public tariffs (/pricing and the catalog it reads): the plan quotas come from
 * billing_plans, the prelaunch and trial values from billing_settings, and no dollar cost cap is read or shown.
 */

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
// The page test reads a fixed catalog; the catalog test calls the real reader (jest.requireActual).
jest.mock('@/lib/billing/publicCatalog', () => ({ ...jest.requireActual('@/lib/billing/publicCatalog'), readPublicPlanCatalog: jest.fn() }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru: dictionary } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    const value = { locale: 'ru', t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key };
    return { useLanguage: () => value };
});
jest.mock('@/app/_components/i18n/server', () => {
    const { ru: dictionary } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    const t = (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key;
    return { getT: async () => t, getServerLocale: async () => 'ru' };
});

const { getServiceClient } = jest.requireMock('@/lib/supabaseService');

type Dictionary = Record<string, string>;
const translator = (dictionary: Dictionary) => (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key;

function table(result: { data: unknown; error: unknown }) {
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'order']) chain[method] = jest.fn(() => chain);
    chain.maybeSingle = jest.fn(async () => result);
    chain.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
    return chain;
}

const PLANS = [
    { code: 'start', name_ru: 'Старт', name_ky: 'Старт', name_en: 'Start', price_month_som: 0, price_year_som: 0, max_active_staff: 2, max_branches: 1,
        whatsapp_monthly_quota: 0, assistant_monthly_quota: 10, client_assistant_monthly_quota: 0, features: [], sort: 10 },
    { code: 'studio', name_ru: 'Студия', name_ky: 'Студия', name_en: 'Studio', price_month_som: 990, price_year_som: 9900, max_active_staff: 5,
        max_branches: 1, whatsapp_monthly_quota: 150, assistant_monthly_quota: 100, client_assistant_monthly_quota: 200, features: ['finance'], sort: 20 },
    { code: 'network', name_ru: 'Сеть', name_ky: 'Тармак', name_en: 'Network', price_month_som: 4990, price_year_som: 49900, max_active_staff: null,
        max_branches: 5, whatsapp_monthly_quota: 1500, assistant_monthly_quota: 1000, client_assistant_monthly_quota: 3000, features: ['finance'], sort: 40 },
];

describe('AI quota copy', () => {
    test('counts with their plural forms in ru, ky and en', () => {
        const tRu = translator(ru as Dictionary);
        expect([1, 3, 10, 21, 1000].map(count => aiCountText('questions', count, tRu, 'ru')))
            .toEqual(['1 вопрос', '3 вопроса', '10 вопросов', '21 вопрос', '1000 вопросов']);
        expect([1, 2, 200].map(count => aiCountText('messages', count, tRu, 'ru'))).toEqual(['1 сообщение', '2 сообщения', '200 сообщений']);
        expect(aiCountText('messages', 1, translator(en as Dictionary), 'en')).toBe('1 message');
        expect(aiCountText('questions', 300, translator(en as Dictionary), 'en')).toBe('300 questions');
        expect(aiCountText('questions', 300, translator(ky as Dictionary), 'ky')).toBe('300 суроо');
    });

    test('plan lines come from the plan values; 0 is «не входит»; no lines without the columns', () => {
        const tRu = translator(ru as Dictionary);
        expect(aiPlanLines(PLANS[0], tRu, 'ru')).toEqual(['ИИ-помощник: 10 вопросов в месяц', 'Чат-запись для клиентов: не входит']);
        expect(aiPlanLines(PLANS[1], tRu, 'ru')).toEqual(['ИИ-помощник: 100 вопросов в месяц', 'Чат-запись для клиентов: 200 сообщений в месяц']);
        expect(aiPlanLines({ assistant_monthly_quota: 0, client_assistant_monthly_quota: 3000 }, translator(en as Dictionary), 'en'))
            .toEqual(['AI assistant: not included', 'Chat booking for clients: 3000 messages per month']);
        expect(aiPlanLines({}, tRu, 'ru')).toEqual([]);
    });
});

describe('readPublicPlanCatalog', () => {
    test('reads the plan quotas and the prelaunch / trial values, never a cost cap', async () => {
        const tables: Record<string, ReturnType<typeof table>> = {};
        getServiceClient.mockReturnValue({
            from: jest.fn((name: string) => {
                tables[name] = table({
                    data: name === 'billing_plans' ? PLANS : {
                        launched_at: null, trial_days: 14, grace_days: 7, launch_trial_days: 90, tax_profile: { mode: 'none' },
                        assistant_prelaunch_quota: 50, assistant_trial_quota: 50, client_assistant_prelaunch_quota: 100, client_assistant_trial_quota: 100,
                    },
                    error: null,
                });
                return tables[name];
            }),
        });
        const actual = jest.requireActual<typeof import('@/lib/billing/publicCatalog')>('@/lib/billing/publicCatalog');
        const catalog = await actual.readPublicPlanCatalog();
        expect(catalog?.ai).toEqual({ prelaunch: { assistant: 50, clientAssistant: 100 }, trial: { assistant: 50, clientAssistant: 100 } });
        expect(catalog?.plans[1]).toMatchObject({ assistant_monthly_quota: 100, client_assistant_monthly_quota: 200 });
        const planColumns = String((tables.billing_plans.select as jest.Mock).mock.calls[0][0]);
        const settingsColumns = String((tables.billing_settings.select as jest.Mock).mock.calls[0][0]);
        expect(planColumns.split(',')).toEqual(expect.arrayContaining(['assistant_monthly_quota', 'client_assistant_monthly_quota']));
        expect(`${planColumns},${settingsColumns}`).not.toMatch(/cost_cap|seller/);
    });
});

describe('/pricing', () => {
    const catalog = (patch: Partial<PublicPlanCatalog> = {}): PublicPlanCatalog => ({
        plans: PLANS as PublicPlanCatalog['plans'], launched: false, trialDays: 14, graceDays: 7, launchTrialDays: 90,
        tax: { mode: 'none', vat_percent: null, sales_tax_percent: null },
        ai: { prelaunch: { assistant: 50, clientAssistant: 100 }, trial: { assistant: 40, clientAssistant: 80 } },
        ...patch,
    });

    test('before launch: every card shows both AI features, and the facts give the prelaunch and trial values', async () => {
        jest.mocked(readPublicPlanCatalog).mockResolvedValue(catalog());
        render(await PricingPage());
        expect(screen.getByTestId('plan-card-start').textContent).toContain('ИИ-помощник: 10 вопросов в месяц');
        expect(screen.getByTestId('plan-card-start').textContent).toContain('Чат-запись для клиентов: не входит');
        expect(screen.getByTestId('plan-card-network').textContent).toContain('ИИ-помощник: 1000 вопросов в месяц');
        expect(screen.getByTestId('plan-card-network').textContent).toContain('Чат-запись для клиентов: 3000 сообщений в месяц');
        expect(screen.getByTestId('plan-cards-ai-note').textContent).toBe(ru['billing.plans.aiNote']);
        expect(screen.getByText(ru['pricing.facts.ai'])).toBeTruthy();
        expect(screen.getByText('Пока тарифы не запущены, ИИ-помощник отвечает на 50 вопросов в месяц, а чат-запись для клиентов принимает 100 сообщений в месяц.')).toBeTruthy();
        expect(screen.getByText('В пробный период ИИ-помощник отвечает на 40 вопросов в месяц, а чат-запись для клиентов принимает 80 сообщений в месяц.')).toBeTruthy();
        expect(document.body.textContent).not.toMatch(/\$|USD/);
    });

    test('after launch the prelaunch fact is gone, the trial fact stays', async () => {
        jest.mocked(readPublicPlanCatalog).mockResolvedValue(catalog({ launched: true }));
        render(await PricingPage());
        expect(screen.queryByText(/Пока тарифы не запущены/)).toBeNull();
        expect(screen.getByText(/В пробный период ИИ-помощник/)).toBeTruthy();
    });
});
