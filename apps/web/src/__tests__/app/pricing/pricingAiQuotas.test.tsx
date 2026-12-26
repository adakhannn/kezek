/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';

import { en } from '@/app/_components/i18n/dictionaries/en';
import { ky } from '@/app/_components/i18n/dictionaries/ky';
import { ru } from '@/app/_components/i18n/dictionaries/ru';
import PricingPage from '@/app/pricing/page';
import { effectiveAiQuota, publicEntitlements, publicPlanRow } from '@/lib/billing/aiPlanQuotas';
import { aiCountText, aiPlanLines, planLimitLines } from '@/lib/billing/aiQuotaText';
import { formatCount } from '@/lib/billing/billingFormat';
import { readPublicPlanCatalog, type PublicPlanCatalog } from '@/lib/billing/publicCatalog';

/*
 * The two AI features in the public tariffs (/pricing and the catalog it reads): the plan quotas come from
 * billing_plans, the prelaunch and trial values from billing_settings; a quota or cost cap of 0 is «не входит», and no
 * dollar cost cap leaves the server. Counts carry the money's thousands separator.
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

const ENV = process.env;
beforeEach(() => { process.env = { ...ENV, ASSISTANT_ENABLED: 'true', CABINET_ASSISTANT_ENABLED: 'true', ANTHROPIC_API_KEY: 'test-key-not-real' }; });
afterAll(() => { process.env = ENV; });
const translator = (dictionary: Dictionary) => (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key;
const NBSP = ' ';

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
    { code: 'salon', name_ru: 'Салон', name_ky: 'Салон', name_en: 'Salon', price_month_som: 2490, price_year_som: 24900, max_active_staff: 12,
        max_branches: 3, whatsapp_monthly_quota: 500, assistant_monthly_quota: 300, client_assistant_monthly_quota: 1000, features: ['finance'], sort: 30 },
    { code: 'network', name_ru: 'Сеть', name_ky: 'Тармак', name_en: 'Network', price_month_som: 4990, price_year_som: 49900, max_active_staff: null,
        max_branches: 5, whatsapp_monthly_quota: 1500, assistant_monthly_quota: 1000, client_assistant_monthly_quota: 3000, features: ['finance'], sort: 40 },
];
const CAPS: Record<string, [number, number]> = { start: [2_000_000, 0], studio: [15_000_000, 4_000_000], salon: [40_000_000, 20_000_000], network: [120_000_000, 60_000_000] };
const withCaps = (plans: typeof PLANS) => plans.map(plan => ({
    ...plan,
    assistant_monthly_cost_cap_micro_usd: CAPS[plan.code][0],
    client_assistant_monthly_cost_cap_micro_usd: CAPS[plan.code][1],
}));

describe('AI quota copy', () => {
    test('counts with their plural forms and the thousands separator in ru, ky and en', () => {
        const tRu = translator(ru as Dictionary);
        expect([1, 3, 10, 21, 1000].map(count => aiCountText('questions', count, tRu, 'ru')))
            .toEqual(['1 вопрос', '3 вопроса', '10 вопросов', '21 вопрос', `1${NBSP}000 вопросов`]);
        expect([1, 2, 200].map(count => aiCountText('messages', count, tRu, 'ru'))).toEqual(['1 сообщение', '2 сообщения', '200 сообщений']);
        expect(aiCountText('messages', 1, translator(en as Dictionary), 'en')).toBe('1 message');
        expect(aiCountText('messages', 3000, translator(en as Dictionary), 'en')).toBe('3,000 messages');
        expect(aiCountText('questions', 300, translator(ky as Dictionary), 'ky')).toBe('300 суроо');
        expect([formatCount(1500, 'ru'), formatCount(1500, 'ky'), formatCount(1500, 'en'), formatCount(999, 'ru')]).toEqual([`1${NBSP}500`, `1${NBSP}500`, '1,500', '999']);
    });

    test('plan lines come from the plan values; 0 is «не входит»; no lines without the columns', () => {
        const tRu = translator(ru as Dictionary);
        expect(aiPlanLines(PLANS[0], tRu, 'ru')).toEqual(['ИИ-помощник: 10 вопросов в месяц', 'Чат-запись для клиентов (сайт и мессенджеры): не входит']);
        expect(aiPlanLines(PLANS[1], tRu, 'ru')).toEqual(['ИИ-помощник: 100 вопросов в месяц', 'Чат-запись для клиентов (сайт и мессенджеры): 200 сообщений в месяц']);
        expect(aiPlanLines({ assistant_monthly_quota: 0, client_assistant_monthly_quota: 3000 }, translator(en as Dictionary), 'en'))
            .toEqual(['AI assistant: not included', 'Chat booking for clients (site and messengers): 3,000 messages per month']);
        expect(aiPlanLines({}, tRu, 'ru')).toEqual([]);
    });

    test('every count of a plan has the same separator, WhatsApp included; no WhatsApp reads «не входит»', () => {
        const tRu = translator(ru as Dictionary);
        expect(planLimitLines(PLANS[3], tRu, 'ru')).toEqual([
            'Активные мастера: без лимита', 'Филиалы: до 5', `WhatsApp клиентам: 1${NBSP}500 в месяц`,
            `ИИ-помощник: 1${NBSP}000 вопросов в месяц`, `Чат-запись для клиентов (сайт и мессенджеры): 3${NBSP}000 сообщений в месяц`,
            'Итоги недели на почту: входит (состав зависит от тарифа)',
        ]);
        expect(planLimitLines(PLANS[0], tRu, 'ru')[2]).toBe('WhatsApp клиентам: не входит');
    });
});

describe('effective AI quotas (server side)', () => {
    test('a cost cap of 0 makes the quota 0; the caps never leave the row', () => {
        expect([effectiveAiQuota(100, 4_000_000), effectiveAiQuota(100, 0), effectiveAiQuota(100, null), effectiveAiQuota(null, 5)]).toEqual([100, 0, 0, 0]);
        const row = publicPlanRow({ ...withCaps(PLANS)[1], client_assistant_monthly_cost_cap_micro_usd: 0 });
        expect([row.assistant_monthly_quota, row.client_assistant_monthly_quota]).toEqual([100, 0]);
        expect(Object.keys(row).some(key => key.includes('cost_cap'))).toBe(false);
    });

    test('«Помощник» off for the deployment: no quota of it anywhere, the client chat stays', () => {
        delete process.env.CABINET_ASSISTANT_ENABLED;
        const row = publicPlanRow(withCaps(PLANS)[1]);
        expect(Object.keys(row).some(key => key.includes('cost_cap'))).toBe(false);
        expect(aiPlanLines(row, translator(ru as Dictionary), 'ru')).toEqual(['Чат-запись для клиентов (сайт и мессенджеры): 200 сообщений в месяц']);
        const limits = { active_staff: 5, assistant_monthly: 50, client_assistant_monthly: 100 };
        expect(publicEntitlements({ launched: false, limits })).toEqual({ launched: false, limits: { active_staff: 5, client_assistant_monthly: 100 } });
        expect(publicEntitlements(null)).toBeNull();
    });
});

describe('readPublicPlanCatalog', () => {
    const settingsRow = {
        launched_at: null, trial_days: 14, grace_days: 7, launch_trial_days: 90, tax_profile: { mode: 'none' },
        assistant_prelaunch_quota: 50, assistant_trial_quota: 50, client_assistant_prelaunch_quota: 100, client_assistant_trial_quota: 100,
        assistant_prelaunch_cost_cap_micro_usd: 7_000_000, assistant_trial_cost_cap_micro_usd: 7_000_000,
        client_assistant_prelaunch_cost_cap_micro_usd: 3_000_000, client_assistant_trial_cost_cap_micro_usd: 3_000_000,
    };
    const read = async (plans: unknown[], settings: Record<string, unknown>) => {
        const tables: Record<string, ReturnType<typeof table>> = {};
        getServiceClient.mockReturnValue({
            from: jest.fn((name: string) => {
                tables[name] = table({ data: name === 'billing_plans' ? plans : settings, error: null });
                return tables[name];
            }),
        });
        const actual = jest.requireActual<typeof import('@/lib/billing/publicCatalog')>('@/lib/billing/publicCatalog');
        return { catalog: await actual.readPublicPlanCatalog(), tables };
    };

    test('plan quotas and the prelaunch / trial values; the trial is the smaller of Salon and the trial bound; caps never returned', async () => {
        const { catalog } = await read(withCaps(PLANS), settingsRow);
        expect(catalog?.ai).toEqual({ prelaunch: { assistant: 50, clientAssistant: 100 }, trial: { assistant: 50, clientAssistant: 100 } });
        expect(catalog?.plans[1]).toMatchObject({ assistant_monthly_quota: 100, client_assistant_monthly_quota: 200 });
        expect(JSON.stringify(catalog)).not.toMatch(/cost_cap|micro_usd/);
    });

    test('Salon below the trial bound wins; a cap of 0 turns a value into 0', async () => {
        const plans = withCaps(PLANS).map(plan => (plan.code === 'salon' ? { ...plan, assistant_monthly_quota: 30, client_assistant_monthly_cost_cap_micro_usd: 0 } : plan));
        const { catalog } = await read(plans, { ...settingsRow, client_assistant_prelaunch_cost_cap_micro_usd: 0, assistant_trial_quota: 40 });
        expect(catalog?.ai).toEqual({ prelaunch: { assistant: 50, clientAssistant: 0 }, trial: { assistant: 30, clientAssistant: 0 } });
        expect(catalog?.plans.find(plan => plan.code === 'salon')?.client_assistant_monthly_quota).toBe(0);
    });
});

describe('/pricing', () => {
    const catalog = (patch: Partial<PublicPlanCatalog> = {}): PublicPlanCatalog => ({
        plans: PLANS as PublicPlanCatalog['plans'], launched: false, trialDays: 14, graceDays: 7, launchTrialDays: 90,
        tax: { mode: 'none', vat_percent: null, sales_tax_percent: null },
        ai: { prelaunch: { assistant: 50, clientAssistant: 100 }, trial: { assistant: 40, clientAssistant: 80 } },
        ...patch,
    });
    const text = () => document.body.textContent ?? '';

    test('launch period: free for everyone at the top, prices «после периода запуска», Q&A instead of the long paragraph', async () => {
        jest.mocked(readPublicPlanCatalog).mockResolvedValue(catalog());
        render(await PricingPage());
        const status = screen.getByRole('status');
        expect(status.textContent).toContain('Сейчас Kelchi бесплатен для всех бизнесов — период запуска');
        expect(status.textContent).toContain(ru['pricing.launch.body'].replace('{days}', '90'));
        expect(screen.getByTestId('plan-card-studio').textContent).toContain('в месяц, после периода запуска');
        expect(screen.getByTestId('plan-card-start').textContent).toContain('навсегда');
        expect(screen.getByText(ru['pricing.faq.nowQ'])).toBeTruthy();
        expect(screen.getByText(ru['pricing.faq.launchA'].replace('{days}', '90'))).toBeTruthy();
        expect(screen.queryByText(ru['pricing.faq.trialQ'])).toBeNull();
        expect(screen.getByText('По счёту: банковским переводом или по QR. Деньги сами не списываются. НДС не облагается.')).toBeTruthy();
        expect(screen.getByTestId('pricing-faq').querySelectorAll('dt').length).toBeLessThanOrEqual(6);
    });

    test('nothing that does not work now is promised: no WhatsApp quota, e-mail, AI quotas or reception; channels are «скоро»', async () => {
        jest.mocked(readPublicPlanCatalog).mockResolvedValue(catalog());
        render(await PricingPage());
        expect(text()).not.toMatch(/WhatsApp клиентам|на почту:|e-mail|ИИ|вопросов в месяц|сообщений в месяц|Ресепшен|ресепшен|\$|USD/);
        expect(screen.getByTestId('plan-soon').textContent).toBe('Скоро: сообщения клиентам в WhatsApp и письма на почту.');
    });

    test('a card shows at most 5 key lines (plus a pointer to the comparison); the full comparison is behind «Сравнить тарифы» with labelled marks', async () => {
        jest.mocked(readPublicPlanCatalog).mockResolvedValue(catalog({
            plans: PLANS.map(plan => (plan.code === 'network' ? { ...plan, features: ['finance', 'promotions', 'analytics_full', 'visit_packages', 'branch_analytics'] } : plan)) as PublicPlanCatalog['plans'],
        }));
        render(await PricingPage());
        for (const code of ['start', 'studio', 'salon', 'network']) {
            expect(screen.getByTestId(`plan-card-${code}`).querySelectorAll('li').length).toBeLessThanOrEqual(6);
        }
        const salon = screen.getByTestId('plan-card-salon').textContent;
        expect(salon).toContain('Всё из «Студия», а также:');
        expect(salon).not.toContain(ru['billing.feature.finance']);
        // Network adds four features to Salon: three are named, the rest points to the comparison.
        expect(screen.getByTestId('plan-card-network').textContent).toContain('И ещё 1 — в сравнении тарифов');
        const compare = screen.getByTestId('plan-compare');
        expect(compare.tagName).toBe('DETAILS');
        expect(compare.querySelector('summary')?.textContent).toContain('Сравнить тарифы');
        expect(compare.querySelectorAll('[role="img"][aria-label="Входит"]').length).toBeGreaterThan(0);
        expect(compare.querySelectorAll('[role="img"][aria-label="Не входит"]').length).toBeGreaterThan(0);
        expect(text()).not.toMatch(/Входит:|Не входит:/);
    });

    test('after launch: no launch banner, plain prices, the trial answer instead of the launch answers', async () => {
        jest.mocked(readPublicPlanCatalog).mockResolvedValue(catalog({ launched: true }));
        render(await PricingPage());
        expect(screen.queryByRole('status')).toBeNull();
        expect(text()).not.toContain('после периода запуска');
        expect(screen.getByText(ru['pricing.faq.trialA'].replace('{days}', '14'))).toBeTruthy();
        expect(screen.queryByText(ru['pricing.faq.nowQ'])).toBeNull();
    });

    test('ru, ky and en have the same pricing keys', () => {
        const keys = (dictionary: Dictionary) => Object.keys(dictionary).filter(key => key.startsWith('pricing.')).sort();
        expect(keys(ky as Dictionary)).toEqual(keys(ru as Dictionary));
        expect(keys(en as Dictionary)).toEqual(keys(ru as Dictionary));
    });
});
