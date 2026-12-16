/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { fail, ok, routedFetch } from '@/__tests__/helpers/favoritesFixtures';
import { ReturnRemindersProfileSwitch } from '@/app/_components/returnReminders/ReturnRemindersProfileSwitch';
import { ServiceReturnReminderBlock } from '@/app/dashboard/services/[id]/ServiceReturnReminderBlock';
import { ReturnReminderSettingsForm } from '@/app/dashboard/settings/ReturnReminderSettingsForm';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    const value = { locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key };
    return { useLanguage: () => value };
});

const DASHBOARD = '/api/dashboard/return-reminders';
const dashboard = (defaultDays: number | null = 30, enabled = true) =>
    ok({ settings: { enabled, defaultDays }, stats: { days: 30, sent: 12, booked: 5 } });

describe('owner settings', () => {
    test('hidden while the feature is off or the route is missing', async () => {
        for (const reply of [fail(503, 'service_unavailable'), fail(404, 'not_found_route')]) {
            routedFetch({ [`GET ${DASHBOARD}`]: reply });
            const { container, unmount } = render(<ReturnReminderSettingsForm bizId="biz-1" />);
            await waitFor(() => expect(global.fetch).toHaveBeenCalled());
            expect(container.innerHTML).toBe('');
            unmount();
        }
    });

    test('switch saved at once, rolled back on failure; stats line', async () => {
        const { calls, set } = routedFetch({
            [`GET ${DASHBOARD}`]: dashboard(),
            [`PUT ${DASHBOARD}`]: ok({ settings: { enabled: false, defaultDays: 30 } }),
        });
        render(<ReturnReminderSettingsForm bizId="biz-1" />);
        expect((await screen.findByTestId('return-reminders-stats')).textContent).toBe('За 30 дней: отправлено 12, записались в течение 7 дней 5');
        const toggle = screen.getByTestId('return-reminders-enabled') as HTMLInputElement;
        expect(toggle.checked).toBe(true);
        fireEvent.click(toggle);
        expect(await screen.findByText('Сохранено')).toBeTruthy();
        expect(toggle.checked).toBe(false);
        expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({ enabled: false });
        // Off: the term field waits until it is back on.
        expect((screen.getByTestId('return-reminders-default-days') as HTMLInputElement).disabled).toBe(true);

        set(`PUT ${DASHBOARD}`, fail(500, 'internal', 'Ошибка сервера'));
        fireEvent.click(toggle);
        expect(await screen.findByText('Ошибка сервера')).toBeTruthy();
        expect(toggle.checked).toBe(false);
    });

    test('default term: 7..365 or empty = «Только по срокам услуг»', async () => {
        const { calls } = routedFetch({
            [`GET ${DASHBOARD}`]: dashboard(30),
            [`PUT ${DASHBOARD}`]: (body) => ok({ settings: { enabled: true, defaultDays: (body as { defaultDays: number | null }).defaultDays } }),
        });
        render(<ReturnReminderSettingsForm bizId="biz-1" />);
        const input = await screen.findByTestId('return-reminders-default-days') as HTMLInputElement;
        expect(input.value).toBe('30');
        const save = screen.getByTestId('return-reminders-save-days') as HTMLButtonElement;
        expect(save.disabled).toBe(true);

        fireEvent.change(input, { target: { value: '400' } });
        fireEvent.click(save);
        expect(await screen.findByText('Срок — от 7 до 365 дней')).toBeTruthy();
        expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(0);

        fireEvent.change(input, { target: { value: '' } });
        expect(screen.getAllByText('Только по срокам услуг').length).toBeGreaterThan(0);
        fireEvent.click(save);
        await screen.findByText('Сохранено');
        expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({ defaultDays: null });

        fireEvent.change(input, { target: { value: '45' } });
        fireEvent.click(save);
        await waitFor(() => expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(2));
        expect(calls.filter((call) => call.method === 'PUT')[1].body).toEqual({ defaultDays: 45 });
        await waitFor(() => expect(input.value).toBe('45'));
    });
});

describe('service block', () => {
    const SERVICE = '/api/dashboard/services/svc-1';
    const service = (returnReminder?: unknown) => ok({ service: { id: 'svc-1', name_ru: 'Стрижка', ...(returnReminder ? { return_reminder: returnReminder } : {}) } });

    test('hidden when the feature is off or the service has no field', async () => {
        routedFetch({ [`GET ${DASHBOARD}`]: fail(503, 'service_unavailable'), [`GET ${SERVICE}`]: service({ mode: 'business', days: null }) });
        const first = render(<ServiceReturnReminderBlock serviceId="svc-1" />);
        await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
        expect(first.container.innerHTML).toBe('');
        first.unmount();
        routedFetch({ [`GET ${DASHBOARD}`]: dashboard(), [`GET ${SERVICE}`]: service() });
        const second = render(<ServiceReturnReminderBlock serviceId="svc-1" />);
        await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
        expect(second.container.innerHTML).toBe('');
    });

    test('«Как у бизнеса (30 дн.)», «Через N дней» with a day field, «Не напоминать»; saved for the group', async () => {
        const { calls } = routedFetch({
            [`GET ${DASHBOARD}`]: dashboard(30),
            [`GET ${SERVICE}`]: service({ mode: 'business', days: null }),
            [`PUT ${SERVICE}/return-reminder`]: (body) => ok({ returnReminder: { mode: (body as { mode: string }).mode, days: (body as { days?: number }).days ?? null }, updated: 3 }),
        });
        render(<ServiceReturnReminderBlock serviceId="svc-1" />);
        expect(await screen.findByText('Как у бизнеса (30 дн.)')).toBeTruthy();
        expect((screen.getByTestId('service-return-reminder-business') as HTMLInputElement).checked).toBe(true);
        const save = screen.getByTestId('service-return-reminder-save') as HTMLButtonElement;
        expect(save.disabled).toBe(true);

        fireEvent.click(screen.getByTestId('service-return-reminder-days'));
        const days = screen.getByTestId('service-return-reminder-days-input');
        fireEvent.click(save);
        expect(await screen.findByText('Срок — от 7 до 365 дней', { selector: '[id$="-error"], p, span' })).toBeTruthy();
        expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(0);
        fireEvent.change(days, { target: { value: '21' } });
        fireEvent.click(save);
        expect(await screen.findByText('Сохранено')).toBeTruthy();
        expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({ mode: 'days', days: 21 });

        fireEvent.click(screen.getByTestId('service-return-reminder-off'));
        fireEvent.click(save);
        await waitFor(() => expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(2));
        expect(calls.filter((call) => call.method === 'PUT')[1].body).toEqual({ mode: 'off' });
    });

    test('a cleared business default reads «Как у бизнеса (не напоминать)»', async () => {
        routedFetch({ [`GET ${DASHBOARD}`]: dashboard(null), [`GET ${SERVICE}`]: service({ mode: 'days', days: 45 }) });
        render(<ServiceReturnReminderBlock serviceId="svc-1" />);
        expect(await screen.findByText('Как у бизнеса (не напоминать)')).toBeTruthy();
        expect((screen.getByTestId('service-return-reminder-days-input') as HTMLInputElement).value).toBe('45');
    });
});

describe('profile switch', () => {
    const ME = '/api/me/return-reminders';

    test('hidden on 503 and 401', async () => {
        for (const reply of [fail(503, 'service_unavailable'), fail(401, 'unauthorized')]) {
            routedFetch({ [`GET ${ME}`]: reply });
            const { container, unmount } = render(<ReturnRemindersProfileSwitch />);
            await waitFor(() => expect(global.fetch).toHaveBeenCalled());
            expect(container.innerHTML).toBe('');
            unmount();
        }
    });

    test('own PUT, saved at once; a failure rolls the switch back', async () => {
        const { calls, set } = routedFetch({ [`GET ${ME}`]: ok({ enabled: true }), [`PUT ${ME}`]: ok({ enabled: false }) });
        render(<ReturnRemindersProfileSwitch />);
        const toggle = await screen.findByTestId('return-reminders-profile-toggle') as HTMLInputElement;
        expect(screen.getByText('Напоминать о повторном визите')).toBeTruthy();
        fireEvent.click(toggle);
        expect(await screen.findByText('Сохранено')).toBeTruthy();
        expect(calls.find((call) => call.method === 'PUT')).toEqual({ method: 'PUT', url: ME, body: { enabled: false } });
        expect(calls.some((call) => call.url.includes('/api/profile'))).toBe(false);

        set(`PUT ${ME}`, fail(500, 'internal'));
        fireEvent.click(toggle);
        expect(await screen.findByText('Не удалось сохранить настройку. Попробуйте ещё раз.')).toBeTruthy();
        expect(toggle.checked).toBe(false);
    });
});
