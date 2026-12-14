/**
 * «Чат-запись для клиентов» in the business settings (docs/assistant/ASSISTANT.md §v3), the website's
 * ClientAssistantSettingsForm: the toggle saved at once, the month counter, the reason lines; owner-only on the server.
 * And «Поддержка» in the profile: the website's support contact for every role.
 */
import React from 'react';
import { Linking } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@shared-client/api';

import { SUPPORT_EMAIL } from '../../../constants/support';
import { apiRequest } from '../../../lib/api';
import { ClientAssistantSettingsSection } from '../../../screens/manage/catalog/ClientAssistantSettingsSection';
import { resetCurrentBusiness } from '../../../screens/manage/currentBusiness';
import { SupportContactSection } from '../../../screens/profile/SupportContactSection';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.setTimeout(30000);

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

const SETTINGS = {
    ok: true, deployment_enabled: true, enabled: false, available: false, used: 12, quota: 200,
    resets_at: '2027-01-01T00:00:00+06:00', exhausted_reason: null,
};

const renderSection = (onOpenBilling?: () => void) => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <ClientAssistantSettingsSection bizId="biz-1" tz="Asia/Bishkek" onOpenBilling={onOpenBilling} />
    </QueryClientProvider>,
);
const STUDIO = { code: 'studio', name_ru: 'Студия', name_ky: 'Студия', name_en: 'Studio' };

beforeEach(() => {
    jest.clearAllMocks();
    resetCurrentBusiness();
});

describe('«Чат-запись для клиентов»', () => {
    test('the counter and the toggle; turning it on is saved at once for the current business', async () => {
        api.mockImplementation(async (endpoint: string, options?: { method?: string }) => {
            if (endpoint === '/me/current-business') return { ok: true };
            if (options?.method === 'POST') return { ...SETTINGS, enabled: true, available: true };
            return SETTINGS;
        });
        renderSection();
        expect(await screen.findByText('Чат-запись для клиентов', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByTestId('settings-client-assistant-counter').props.children.join(''))
            .toBe('Сообщений в этом месяце: 12 из 200 · Лимит обновится 1 января');

        fireEvent.press(screen.getByTestId('settings-client-assistant-switch'));
        expect(await screen.findByText('Сохранено')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/dashboard/client-assistant', { method: 'POST', body: JSON.stringify({ enabled: true }), headers: { 'X-Kezek-Biz-Id': 'biz-1' } });
        expect(api).toHaveBeenCalledWith('/me/current-business', expect.objectContaining({ body: JSON.stringify({ bizId: 'biz-1' }) }));
    });

    test('a refused save rolls the toggle back with the server\'s text; reason and deployment lines', async () => {
        api.mockImplementation(async (endpoint: string, options?: { method?: string }) => {
            if (endpoint === '/me/current-business') return { ok: true };
            if (options?.method === 'POST') throw new ApiError('Нет доступа', 403, { ok: false, error: 'forbidden', message: 'Настройку меняет только владелец' });
            return { ...SETTINGS, quota: 0, deployment_enabled: false, exhausted_reason: 'not_in_plan', required_plan: null };
        });
        renderSection();
        // No plan in the catalog has the chat: the generic sentence, no plan names from the copy.
        expect(await screen.findByText('Чат-запись не входит в ваш тариф.', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByTestId('settings-client-assistant-deployment-off')).toBeTruthy();
        expect(screen.queryByTestId('settings-client-assistant-counter')).toBeNull();

        fireEvent.press(screen.getByTestId('settings-client-assistant-switch'));
        expect(await screen.findByText('Настройку меняет только владелец')).toBeTruthy();
        expect(screen.getByTestId('settings-client-assistant-switch').props.accessibilityState).toEqual(expect.objectContaining({ checked: false }));
    });

    test('not in the plan: the plan from the catalog and a button to «Тариф и оплата»', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/me/current-business') return { ok: true };
            return { ...SETTINGS, quota: 0, exhausted_reason: 'not_in_plan', required_plan: STUDIO };
        });
        const onOpenBilling = jest.fn();
        renderSection(onOpenBilling);
        expect(await screen.findByText('Чат-запись не входит в ваш тариф. Есть в тарифе «Студия» и выше.', undefined, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByTestId('settings-client-assistant-billing'));
        expect(onOpenBilling).toHaveBeenCalledTimes(1);
    });

    test('the spending limit: the chat is hidden until the date, no amounts and no billing button', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/me/current-business') return { ok: true };
            return { ...SETTINGS, enabled: true, exhausted_reason: 'cost_cap', required_plan: STUDIO };
        });
        renderSection(jest.fn());
        expect(await screen.findByText('Лимит чата на этот месяц исчерпан: чат скрыт до 1 января.', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('settings-client-assistant-billing')).toBeNull();
    });

    test('an older server (404) shows nothing; a failed read shows the error with retry', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/me/current-business') return { ok: true };
            throw new ApiError('Not found', 404, null);
        });
        const first = renderSection();
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/client-assistant', { headers: { 'X-Kezek-Biz-Id': 'biz-1' } }));
        expect(screen.queryByTestId('settings-client-assistant')).toBeNull();
        first.unmount();

        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/me/current-business') return { ok: true };
            throw new ApiError('Server', 503, null);
        });
        renderSection();
        expect(await screen.findByText('Не удалось загрузить настройки чат-записи.', undefined, { timeout: 5000 })).toBeTruthy();
        api.mockImplementation(async (endpoint: string) => (endpoint === '/me/current-business' ? { ok: true } : SETTINGS));
        fireEvent.press(screen.getByText('Повторить'));
        expect(await screen.findByTestId('settings-client-assistant-counter')).toBeTruthy();
    });

    test('another business current on the website: «Обновите экран», and «Повторить» makes this one current again', async () => {
        let mismatch = true;
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/me/current-business') return { ok: true };
            if (mismatch) throw new ApiError('Открыт другой бизнес', 409, { ok: false, error: 'business_mismatch' });
            return SETTINGS;
        });
        renderSection();
        expect(await screen.findByText('Открыт другой бизнес. Обновите экран и повторите.', undefined, { timeout: 5000 })).toBeTruthy();
        const selections = () => api.mock.calls.filter(([endpoint]) => endpoint === '/me/current-business').length;
        expect(selections()).toBe(1);
        mismatch = false;
        fireEvent.press(screen.getByText('Повторить'));
        expect(await screen.findByTestId('settings-client-assistant-counter')).toBeTruthy();
        // The cached choice was dropped: the business was sent again before the second read.
        expect(selections()).toBe(2);
    });
});

describe('«Запись через WhatsApp»', () => {
    const WA = { connected: true, enabled: false, in_plan: true, available: false, url: null };
    const serve = (whatsapp: unknown, onPost?: (body: unknown) => unknown) => api.mockImplementation(async (endpoint: string, options?: { method?: string; body?: unknown }) => {
        if (endpoint === '/me/current-business') return { ok: true };
        if (options?.method === 'POST') return onPost?.(JSON.parse(typeof options.body === 'string' ? options.body : '{}'));
        return { ...SETTINGS, whatsapp };
    });

    test('not connected: «WhatsApp ещё не подключён», the switch cannot be turned on', async () => {
        serve({ ...WA, connected: false });
        renderSection();
        expect(await screen.findByText('WhatsApp ещё не подключён', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByTestId('settings-client-assistant-whatsapp-switch').props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
    });

    test('not in the plan: says so', async () => {
        serve({ ...WA, in_plan: false });
        renderSection();
        expect(await screen.findByText('Запись через WhatsApp не входит в ваш тариф.', undefined, { timeout: 5000 })).toBeTruthy();
    });

    test('the owner turns it on: POST {whatsapp_enabled} for the current business, then the clients\' link opens WhatsApp', async () => {
        const url = 'https://wa.me/996555000111?text=%23k-abc234';
        serve(WA, () => ({ ...SETTINGS, whatsapp: { ...WA, enabled: true, available: true, url } }));
        const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
        renderSection();
        fireEvent.press(await screen.findByTestId('settings-client-assistant-whatsapp-switch', undefined, { timeout: 5000 }));
        expect(await screen.findByText('Сохранено')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/dashboard/client-assistant', { method: 'POST', body: JSON.stringify({ whatsapp_enabled: true }), headers: { 'X-Kezek-Biz-Id': 'biz-1' } });
        fireEvent.press(await screen.findByTestId('settings-client-assistant-whatsapp-link'));
        expect(open).toHaveBeenCalledWith(url);
        open.mockRestore();
    });

    test('an older server without the section: no WhatsApp row', async () => {
        serve(undefined);
        renderSection();
        await screen.findByTestId('settings-client-assistant-switch', undefined, { timeout: 5000 });
        expect(screen.queryByTestId('settings-client-assistant-whatsapp-switch')).toBeNull();
    });
});

describe('«Поддержка» in the profile', () => {
    test('the website\'s support e-mail and WhatsApp open the mail app and WhatsApp', async () => {
        const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
        render(<SupportContactSection />);
        expect(screen.getByText('Поддержка')).toBeTruthy();
        expect(screen.getByText(SUPPORT_EMAIL)).toBeTruthy();
        expect(screen.getByText('+996 500 574 029')).toBeTruthy();
        fireEvent.press(screen.getByTestId('profile-support-email'));
        fireEvent.press(screen.getByTestId('profile-support-whatsapp'));
        expect(open).toHaveBeenCalledWith(`mailto:${SUPPORT_EMAIL}`);
        expect(open).toHaveBeenCalledWith('https://wa.me/996500574029');
        open.mockRestore();
    });
});
