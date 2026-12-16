/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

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
        render(<ClientAssistantSettingsForm bizId="biz-1" />);
        const reason = await screen.findByTestId('client-assistant-reason');
        expect(reason.textContent).toBe('Чат-запись не входит в ваш тариф. Есть в тарифе «Студия» и выше. Тариф и оплата');
        expect(screen.getByTestId('client-assistant-billing-link').getAttribute('href')).toBe('/dashboard/billing');
        expect(reason.textContent).not.toMatch(/Салон|Сеть/);
    });

    test('in English the plan name is the English one, with plain quotes', async () => {
        answer({ ...base, exhausted_reason: 'not_in_plan', required_plan: studio }, 'en');
        render(<ClientAssistantSettingsForm bizId="biz-1" />);
        expect((await screen.findByTestId('client-assistant-reason')).textContent).toContain('It is in the "Studio" plan and above.');
    });

    test('no plan has the chat: the generic sentence only, still with the link', async () => {
        answer({ ...base, exhausted_reason: 'not_in_plan', required_plan: null });
        render(<ClientAssistantSettingsForm bizId="biz-1" />);
        const reason = await screen.findByTestId('client-assistant-reason');
        expect(reason.textContent).toBe('Чат-запись не входит в ваш тариф. Тариф и оплата');
    });

    test('the spending limit: the chat is hidden until the date, no amounts, no link', async () => {
        answer({ ...base, plan_code: 'studio', quota: 200, used: 40, enabled: true, exhausted_reason: 'cost_cap', required_plan: studio });
        render(<ClientAssistantSettingsForm bizId="biz-1" />);
        const reason = await screen.findByTestId('client-assistant-reason');
        expect(reason.textContent).toBe('Лимит чата на этот месяц исчерпан: чат скрыт до 1 января.');
        expect(screen.queryByTestId('client-assistant-billing-link')).toBeNull();
        expect(document.body.textContent).not.toMatch(/\$|USD/);
    });

    describe('«Запись через WhatsApp»', () => {
        const wa = { connected: true, enabled: false, in_plan: true, available: false, url: null };

        test('not connected: «WhatsApp ещё не подключён» and the toggle cannot be turned on', async () => {
            answer({ ...base, whatsapp: { ...wa, connected: false } });
            render(<ClientAssistantSettingsForm bizId="biz-1" />);
            expect((await screen.findByTestId('client-assistant-whatsapp-not-connected')).textContent).toBe('WhatsApp ещё не подключён');
            expect((screen.getByTestId('client-assistant-whatsapp-toggle') as HTMLInputElement).disabled).toBe(true);
        });

        test('not in the plan: says so and stays off', async () => {
            answer({ ...base, whatsapp: { ...wa, in_plan: false } });
            render(<ClientAssistantSettingsForm bizId="biz-1" />);
            expect((await screen.findByTestId('client-assistant-whatsapp-not-in-plan')).textContent).toBe('Запись через WhatsApp не входит в ваш тариф.');
            expect((screen.getByTestId('client-assistant-whatsapp-toggle') as HTMLInputElement).disabled).toBe(true);
        });

        test('the owner turns it on: POST {whatsapp_enabled}, then the clients\' link is shown', async () => {
            answer({ ...base, whatsapp: wa });
            render(<ClientAssistantSettingsForm bizId="biz-1" />);
            const toggle = await screen.findByTestId('client-assistant-whatsapp-toggle') as HTMLInputElement;
            expect(toggle.disabled).toBe(false);
            const url = 'https://wa.me/996555000111?text=%23k-abc234';
            jest.mocked(global.fetch).mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ...base, whatsapp: { ...wa, enabled: true, available: true, url } }) } as Response);
            fireEvent.click(toggle);
            await waitFor(() => expect(screen.getByTestId('client-assistant-whatsapp-link').getAttribute('href')).toBe(url));
            expect(jest.mocked(global.fetch)).toHaveBeenLastCalledWith('/api/dashboard/client-assistant', expect.objectContaining({
                method: 'POST', body: JSON.stringify({ whatsapp_enabled: true }),
            }));
        });

        test('the Telegram row is its own switch: POST {telegram_enabled}, WhatsApp stays as it was', async () => {
            const tg = { ...wa };
            answer({ ...base, whatsapp: { ...wa, connected: false }, telegram: tg });
            render(<ClientAssistantSettingsForm bizId="biz-1" />);
            const toggle = await screen.findByTestId('client-assistant-telegram-toggle') as HTMLInputElement;
            expect(toggle.disabled).toBe(false);
            expect(screen.getByTestId('client-assistant-telegram').textContent).toContain('Запись через Telegram');
            const url = 'https://t.me/kezek_auth_bot?start=kb1_abc234_ru';
            jest.mocked(global.fetch).mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ...base, whatsapp: { ...wa, connected: false }, telegram: { ...tg, enabled: true, available: true, url } }) } as Response);
            fireEvent.click(toggle);
            await waitFor(() => expect(screen.getByTestId('client-assistant-telegram-link').getAttribute('href')).toBe(url));
            expect(jest.mocked(global.fetch)).toHaveBeenLastCalledWith('/api/dashboard/client-assistant', expect.objectContaining({
                method: 'POST', body: JSON.stringify({ telegram_enabled: true }),
            }));
            expect((screen.getByTestId('client-assistant-whatsapp-toggle') as HTMLInputElement).checked).toBe(false);
        });

        test('Telegram not connected: says so and cannot be turned on', async () => {
            answer({ ...base, whatsapp: wa, telegram: { ...wa, connected: false } });
            render(<ClientAssistantSettingsForm bizId="biz-1" />);
            expect((await screen.findByTestId('client-assistant-telegram-not-connected')).textContent).toBe('Telegram ещё не подключён');
            expect((screen.getByTestId('client-assistant-telegram-toggle') as HTMLInputElement).disabled).toBe(true);
        });

        test('an older server without the section: no WhatsApp row at all', async () => {
            answer({ ...base });
            render(<ClientAssistantSettingsForm bizId="biz-1" />);
            await screen.findByTestId('client-assistant-toggle');
            expect(screen.queryByTestId('client-assistant-whatsapp')).toBeNull();
            expect(screen.queryByTestId('client-assistant-telegram')).toBeNull();
        });
    });
});
