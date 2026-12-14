/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { getT } from '@/app/_components/i18n/server';
import { ClientAssistantSettingsForm } from '@/app/dashboard/settings/ClientAssistantSettingsForm';

/*
 * «Чат-запись для клиентов» in the business settings: when the chat is not in the plan, the plan that has it comes from
 * the server (client_assistant_settings.required_plan), never from the copy, with a link to «Тариф и оплата»; the
 * spending limit reads «Лимит чата на этот месяц исчерпан: чат скрыт до {date}».
 */

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));

const originalFetch = global.fetch;
const base = { ok: true, deployment_enabled: true, enabled: false, available: false, used: 0, quota: 0, plan_code: 'start', resets_at: '2026-12-31T19:00:00Z' };
const studio = { code: 'studio', name_ru: 'Студия', name_ky: 'Студия', name_en: 'Studio' };

function answer(body: Record<string, unknown>, locale: 'ru' | 'ky' | 'en' = 'ru') {
    jest.mocked(useLanguage).mockReturnValue({ locale, t: getT(locale) } as ReturnType<typeof useLanguage>);
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => body })) as unknown as typeof fetch;
}

afterEach(() => { global.fetch = originalFetch; });

describe('ClientAssistantSettingsForm', () => {
    test('not in the plan: names the plan from the catalog and links to the billing page', async () => {
        answer({ ...base, exhausted_reason: 'not_in_plan', required_plan: studio });
        render(<ClientAssistantSettingsForm />);
        const reason = await screen.findByTestId('client-assistant-reason');
        expect(reason.textContent).toBe('Чат-запись не входит в ваш тариф. Есть в тарифе «Студия» и выше. Тариф и оплата');
        expect(screen.getByTestId('client-assistant-billing-link').getAttribute('href')).toBe('/dashboard/billing');
        expect(reason.textContent).not.toMatch(/Салон|Сеть/);
    });

    test('in English the plan name is the English one, with plain quotes', async () => {
        answer({ ...base, exhausted_reason: 'not_in_plan', required_plan: studio }, 'en');
        render(<ClientAssistantSettingsForm />);
        expect((await screen.findByTestId('client-assistant-reason')).textContent).toContain('It is in the "Studio" plan and above.');
    });

    test('no plan has the chat: the generic sentence only, still with the link', async () => {
        answer({ ...base, exhausted_reason: 'not_in_plan', required_plan: null });
        render(<ClientAssistantSettingsForm />);
        const reason = await screen.findByTestId('client-assistant-reason');
        expect(reason.textContent).toBe('Чат-запись не входит в ваш тариф. Тариф и оплата');
    });

    test('the spending limit: the chat is hidden until the date, no amounts, no link', async () => {
        answer({ ...base, plan_code: 'studio', quota: 200, used: 40, enabled: true, exhausted_reason: 'cost_cap', required_plan: studio });
        render(<ClientAssistantSettingsForm />);
        const reason = await screen.findByTestId('client-assistant-reason');
        expect(reason.textContent).toBe('Лимит чата на этот месяц исчерпан: чат скрыт до 1 января.');
        expect(screen.queryByTestId('client-assistant-billing-link')).toBeNull();
        expect(document.body.textContent).not.toMatch(/\$|USD/);
    });
});
