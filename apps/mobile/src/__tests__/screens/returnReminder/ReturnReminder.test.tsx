/**
 * «Напоминания о повторном визите» (return reminders CONTRACT §5B, §7 mobile): the reminder page per
 * `rebook.action`, the opt-out, the push routing (valid / invalid token, cold start), the profile switch
 * hidden on 503, the owner's settings and the service field, and the period texts in three languages.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import type { ReturnReminderOpenView } from '@shared-client/returnReminders';

import { createTranslate } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { bookingUrlFromNotification, initialNotificationUrl } from '../../../lib/pushNotifications';
import { linking } from '../../../navigation/linking';
import BusinessSettingsScreen from '../../../screens/manage/catalog/BusinessSettingsScreen';
import ServiceEditScreen from '../../../screens/manage/catalog/ServiceEditScreen';
import { ReturnRemindersSwitch } from '../../../screens/profile/ReturnRemindersSwitch';
import ReturnReminderScreen from '../../../screens/returnReminder/ReturnReminderScreen';
import { parseReturnDays, returnPeriodText } from '../../../screens/returnReminder/returnReminderApi';
import { createTestQueryClient } from '../../testQueryClient';

const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123-_9';
const BOOKING_ID = '33333333-3333-4333-8333-333333333333';
const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
const mockShowToast = jest.fn();
const mockParams: { token: string; stop?: string } = { token: TOKEN };

jest.mock('@react-navigation/native', () => ({
    ...jest.requireActual('@react-navigation/native'),
    useNavigation: () => ({ navigate: mockNavigate, popTo: mockNavigate, goBack: mockGoBack }),
    useRoute: () => ({ params: mockParams }),
}));
jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));
jest.mock('../../../screens/manage/catalog/ServiceMastersSection', () => ({ ServiceMastersSection: () => null }));
jest.setTimeout(30000);

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

type Route = (endpoint: string, init?: RequestInit) => unknown;

function mockRoutes(route: Route) {
    api.mockImplementation(async (endpoint: string, init?: RequestInit) => {
        const answer = route(endpoint, init);
        if (answer instanceof Error) throw answer;
        return answer as never;
    });
}

const httpError = (status: number, error: string) => Object.assign(new Error(error), { status, details: { ok: false, error } });

const bodiesOf = (endpoint: string, method = 'POST') => api.mock.calls
    .filter(([path, init]) => path === endpoint && (init as RequestInit | undefined)?.method === method)
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)));

function renderWith(node: React.ReactElement) {
    return render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);
}

const OPEN: ReturnReminderOpenView = {
    state: 'open',
    businessName: 'Barber X',
    businessSlug: 'barber-x',
    branchName: 'Центр',
    staffName: 'Азамат',
    service: { nameRu: 'Стрижка', nameKy: 'Чач кыркуу', nameEn: 'Haircut' },
    lastVisitAt: '2026-11-12T08:00:00Z',
    timeZone: 'Asia/Bishkek',
    elapsedDays: 28,
    optedOut: 'none',
    rebook: {
        action: 'slots',
        preset: { branchId: 'br-1', staffId: 'st-1', serviceIds: ['sv-1'] },
        webPath: '/b/barber-x/booking?branch=br-1&staff=st-1&service=sv-1&rebook=1',
    },
};

beforeEach(() => {
    jest.clearAllMocks();
    mockParams.token = TOKEN;
    delete mockParams.stop;
});

describe('the period of the reminder', () => {
    const [ru, ky, en] = (['ru', 'ky', 'en'] as const).map(createTranslate);

    test('days under 14, whole weeks up to 9, months from 60, otherwise rounded weeks (CONTRACT §3B)', () => {
        const table = [7, 13, 14, 21, 28, 30, 45, 60, 90, 120, 365].map((days) => [days, returnPeriodText(ru, days)]);
        expect(table).toEqual([
            [7, '7 дней'], [13, '13 дней'], [14, '2 недели'], [21, '3 недели'], [28, '4 недели'], [30, '4 недели'],
            [45, '6 недель'], [60, '2 месяца'], [90, '3 месяца'], [120, '4 месяца'], [365, '12 месяцев'],
        ]);
        expect([7, 13, 28, 60, 365].map((days) => returnPeriodText(ky, days))).toEqual(['7 күн', '13 күн', '4 жума', '2 ай', '12 ай']);
        expect([7, 13, 21, 30, 60].map((days) => returnPeriodText(en, days))).toEqual(['7 days', '13 days', '3 weeks', '4 weeks', '2 months']);
        expect(returnPeriodText(ru, 21 * 7 + 0)).toBe('5 месяцев');
    });

    test('a term field accepts whole days 7..365 only', () => {
        expect(['7', ' 30 ', '365', '6', '366', '3.5', '', 'abc'].map(parseReturnDays)).toEqual([7, 30, 365, null, null, null, null, null]);
    });
});

describe('the reminder page', () => {
    test('the text, the last visit in the salon zone; «Записаться» opens the time step with the same master', async () => {
        mockRoutes(() => ({ ok: true, data: OPEN }));
        renderWith(<ReturnReminderScreen />);

        expect(await screen.findByText('Прошло 4 недели после «Стрижка» у мастера Азамат в Barber X. Записаться снова?')).toBeTruthy();
        expect(screen.getByText('Barber X · Центр')).toBeTruthy();
        expect(screen.getByText(/^Последний визит 12 нояб\./)).toBeTruthy();
        expect(bodiesOf('/api/return-reminders/view')).toEqual([{ token: TOKEN }]);

        fireEvent.press(screen.getByTestId('return-reminder-book'));
        expect(mockNavigate).toHaveBeenCalledWith('Booking', {
            slug: 'barber-x', previewName: 'Barber X', branch: 'br-1', staff: 'st-1', service: ['sv-1'], rebook: '1',
        });
    });

    test('choose_staff opens the master step; business_page the salon; no rebook means no button', async () => {
        const answers: ReturnReminderOpenView[] = [
            { ...OPEN, rebook: { ...OPEN.rebook!, action: 'choose_staff' } },
            { ...OPEN, rebook: { ...OPEN.rebook!, action: 'business_page' } },
            { ...OPEN, rebook: null, service: null },
        ];
        for (const answer of answers.slice(0, 2)) {
            mockRoutes(() => ({ ok: true, data: answer }));
            const view = renderWith(<ReturnReminderScreen />);
            fireEvent.press(await screen.findByTestId('return-reminder-book'));
            view.unmount();
        }
        expect(mockNavigate.mock.calls).toEqual([
            ['Booking', { slug: 'barber-x', previewName: 'Barber X', branch: 'br-1', service: ['sv-1'], rebook: '1' }],
            ['Business', { slug: 'barber-x', previewName: 'Barber X' }],
        ]);

        mockRoutes(() => ({ ok: true, data: answers[2] }));
        renderWith(<ReturnReminderScreen />);
        expect(await screen.findByText('Прошло 4 недели после визита к мастеру Азамат в Barber X. Записаться снова?')).toBeTruthy();
        expect(screen.getByText('Сейчас сюда нельзя записаться онлайн')).toBeTruthy();
        expect(screen.queryByTestId('return-reminder-book')).toBeNull();
    });

    test('«Больше не напоминать»: this salon or every salon, sent with the token', async () => {
        mockRoutes((endpoint) => (endpoint.endsWith('/view') ? { ok: true, data: OPEN } : { ok: true, data: { state: 'opted_out' } }));
        renderWith(<ReturnReminderScreen />);
        fireEvent.press(await screen.findByTestId('return-reminder-stop'));
        fireEvent.press(await screen.findByTestId('return-reminder-stop-business'));
        expect(await screen.findByText('Готово, больше не напомним')).toBeTruthy();
        expect(bodiesOf('/api/return-reminders/opt-out')).toEqual([{ token: TOKEN, scope: 'business' }]);

        // Opted out of this salon: «ни от каких салонов» is still offered.
        fireEvent.press(screen.getByTestId('return-reminder-stop-all-now'));
        await waitFor(() => expect(bodiesOf('/api/return-reminders/opt-out')).toEqual([
            { token: TOKEN, scope: 'business' }, { token: TOKEN, scope: 'all' },
        ]));
        await waitFor(() => expect(screen.queryByTestId('return-reminder-stop-all-now')).toBeNull());
    });

    test('already opted out of everything: says so, nothing to press; ?stop=1 opens the choice at once', async () => {
        mockRoutes(() => ({ ok: true, data: { ...OPEN, optedOut: 'all' } }));
        const view = renderWith(<ReturnReminderScreen />);
        expect(await screen.findByText('Напоминания выключены для всех заведений')).toBeTruthy();
        expect(screen.queryByTestId('return-reminder-stop')).toBeNull();
        view.unmount();

        mockParams.stop = '1';
        mockRoutes(() => ({ ok: true, data: OPEN }));
        renderWith(<ReturnReminderScreen />);
        expect(await screen.findByTestId('return-reminder-stop-all')).toBeTruthy();
    });

    test('a malformed token is never sent; an invalid link leads home; a failed read retries', async () => {
        mockParams.token = 'short';
        const first = renderWith(<ReturnReminderScreen />);
        expect(await screen.findByText('Ссылка больше не действует')).toBeTruthy();
        expect(api).not.toHaveBeenCalled();
        fireEvent.press(screen.getByText('На главную'));
        expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Home' });
        first.unmount();

        mockParams.token = TOKEN;
        let fail = true;
        mockRoutes(() => (fail ? new Error('Network request failed') : { ok: true, data: { state: 'invalid' } }));
        renderWith(<ReturnReminderScreen />);
        const retry = await screen.findByTestId('return-reminder-error-retry');
        fail = false;
        fireEvent.press(retry);
        expect(await screen.findByText('Ссылка больше не действует')).toBeTruthy();
    });
});

describe('the push and the link', () => {
    const response = (data: unknown) => ({ notification: { request: { content: { data } } } }) as never;

    test('a return reminder opens its page; without a valid token the anchor visit, as older builds do', () => {
        const push = { type: 'return_reminder', token: TOKEN, bookingId: BOOKING_ID, bizId: 'biz-1' };
        expect(bookingUrlFromNotification(response(push))).toBe(`kezek://rr/${TOKEN}`);
        expect(bookingUrlFromNotification(response({ ...push, token: '../cabinet' }))).toBe(`kezek://booking/${BOOKING_ID}`);
        expect(bookingUrlFromNotification(response({ ...push, token: undefined, bookingId: 'nope' }))).toBeNull();
    });

    test('a cold start from the push opens the page', async () => {
        jest.mocked(Notifications.getLastNotificationResponseAsync).mockResolvedValueOnce(
            response({ type: 'return_reminder', token: TOKEN, bookingId: BOOKING_ID, bizId: 'biz-1' }),
        );
        await expect(initialNotificationUrl()).resolves.toBe(`kezek://rr/${TOKEN}`);
    });

    test('kezek://rr/<token> and https://kezek.vercel.app/rr/<token>?stop=1 reach the screen', () => {
        const screens = linking.config!.screens as Record<string, { path?: string; parse?: Record<string, (value: string) => string> }>;
        expect(screens.ReturnReminder.path).toBe('rr/:token');
        expect(screens.ReturnReminder.parse?.stop?.('1')).toBe('1');
    });
});

describe('the profile switch', () => {
    test('shown with the account state; a change is saved on its own route and flips back on failure', async () => {
        let fail = false;
        mockRoutes((_endpoint, init) => {
            if (init?.method === 'PUT') return fail ? httpError(500, 'internal') : { ok: true, data: JSON.parse(String(init.body)) };
            return { ok: true, data: { enabled: true } };
        });
        renderWith(<ReturnRemindersSwitch userId="user-1" />);
        const toggle = await screen.findByTestId('profile-return-reminders-switch');
        expect(toggle.props.value).toBe(true);

        fireEvent(toggle, 'valueChange', false);
        await waitFor(() => expect(bodiesOf('/api/me/return-reminders', 'PUT')).toEqual([{ enabled: false }]));
        await waitFor(() => expect(screen.getByTestId('profile-return-reminders-switch').props.value).toBe(false));

        fail = true;
        fireEvent(screen.getByTestId('profile-return-reminders-switch'), 'valueChange', true);
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Не удалось сохранить настройку. Попробуйте ещё раз.', 'error'));
        await waitFor(() => expect(screen.getByTestId('profile-return-reminders-switch').props.value).toBe(false));
    });

    test('hidden while the feature is off (503) and on an older server (404)', async () => {
        for (const failure of [httpError(503, 'service_unavailable'), httpError(404, 'not_found_route')]) {
            mockRoutes(() => failure);
            const view = renderWith(<ReturnRemindersSwitch userId="user-1" />);
            await waitFor(() => expect(api).toHaveBeenCalledWith('/api/me/return-reminders'));
            await act(async () => undefined);
            expect(screen.queryByTestId('profile-return-reminders')).toBeNull();
            view.unmount();
        }
    });
});

describe('the owner', () => {
    const params = { bizId: 'biz-1', bizName: 'Barber X', tz: 'Asia/Bishkek' };
    const props = (routeParams: Record<string, unknown>) => ({
        navigation: { navigate: mockNavigate, goBack: mockGoBack },
        route: { key: 'k', name: 'x', params: routeParams },
    }) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    const settings = { contact_phone: null, contact_whatsapp: null, contact_email: null, website_url: null, tz: 'Asia/Bishkek' };
    const dashboard = { settings: { enabled: true, defaultDays: 30 }, stats: { days: 30, sent: 12, booked: 5 } };

    test('settings: on by default, the default term 7..365 or empty, the 30-day numbers', async () => {
        mockRoutes((endpoint, init) => {
            if (endpoint === '/api/dashboard/return-reminders') {
                if (init?.method === 'PUT') {
                    const body = JSON.parse(String(init.body));
                    return { ok: true, data: { settings: { ...dashboard.settings, ...body } } };
                }
                return { ok: true, data: dashboard };
            }
            return { ok: true, data: settings };
        });
        renderWith(<BusinessSettingsScreen {...props(params)} />);

        expect(await screen.findByText('За 30 дней: отправлено 12, записались в течение 7 дней 5')).toBeTruthy();
        expect(screen.getByTestId('settings-return-reminders-days').props.value).toBe('30');

        fireEvent.changeText(screen.getByTestId('settings-return-reminders-days'), '5');
        fireEvent.press(screen.getByTestId('settings-return-reminders-save'));
        expect(await screen.findByText('Срок — от 7 до 365 дней')).toBeTruthy();
        expect(bodiesOf('/api/dashboard/return-reminders', 'PUT')).toEqual([]);

        fireEvent.changeText(screen.getByTestId('settings-return-reminders-days'), '');
        fireEvent.press(screen.getByTestId('settings-return-reminders-save'));
        await waitFor(() => expect(bodiesOf('/api/dashboard/return-reminders', 'PUT')).toEqual([{ defaultDays: null }]));

        fireEvent.press(screen.getByTestId('settings-return-reminders-switch'));
        await waitFor(() => expect(bodiesOf('/api/dashboard/return-reminders', 'PUT')).toEqual([{ defaultDays: null }, { enabled: false }]));
    });

    test('settings are hidden while the feature is off', async () => {
        mockRoutes((endpoint) => (endpoint === '/api/dashboard/return-reminders' ? httpError(503, 'service_unavailable') : { ok: true, data: settings }));
        renderWith(<BusinessSettingsScreen {...props(params)} />);
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/return-reminders'));
        await act(async () => undefined);
        expect(screen.queryByTestId('settings-return-reminders')).toBeNull();
    });

    function serviceRoutes(returnReminder: unknown, failSave = false): Route {
        return (endpoint, init) => {
            if (endpoint === '/api/dashboard/return-reminders') return { ok: true, data: dashboard };
            if (endpoint.endsWith('/return-reminder')) {
                return failSave ? httpError(500, 'internal') : { ok: true, data: { returnReminder: JSON.parse(String(init?.body)), updated: 2 } };
            }
            if (endpoint === '/services/s1/update') return { ok: true };
            return {
                ok: true,
                data: {
                    service: {
                        id: 's1', name_ru: 'Стрижка', name_ky: null, name_en: null, duration_min: 30, price_from: 500, price_to: 500,
                        active: true, branch_id: 'br-1', ...(returnReminder ? { return_reminder: returnReminder } : {}),
                    },
                    branches: [{ id: 'br-1', name: 'Центр' }],
                    serviceBranchIds: ['br-1'],
                },
            };
        };
    }

    test('service field: «Как у бизнеса (30 дн.)»; «Через N дней» is checked, then saved after the service', async () => {
        mockRoutes(serviceRoutes({ mode: 'business', days: null }));
        renderWith(<ServiceEditScreen {...props({ ...params, serviceId: 's1' })} />);
        expect(await screen.findByText('Как у бизнеса (30 дн.)')).toBeTruthy();

        fireEvent.press(screen.getByTestId('service-return-reminder-days'));
        fireEvent.changeText(screen.getByPlaceholderText('30'), '5');
        fireEvent.press(screen.getByTestId('service-save'));
        expect(await screen.findByText('Срок — от 7 до 365 дней')).toBeTruthy();
        expect(api.mock.calls.filter(([endpoint]) => endpoint === '/services/s1/update')).toEqual([]);

        fireEvent.changeText(screen.getByPlaceholderText('30'), '21');
        fireEvent.press(screen.getByTestId('service-save'));
        await waitFor(() => expect(bodiesOf('/api/dashboard/services/s1/return-reminder', 'PUT')).toEqual([{ mode: 'days', days: 21 }]));
        const order = api.mock.calls.map(([endpoint]) => endpoint).filter((endpoint) => endpoint === '/services/s1/update' || endpoint.endsWith('/return-reminder'));
        expect(order).toEqual(['/services/s1/update', '/api/dashboard/services/s1/return-reminder']);
        await waitFor(() => expect(mockGoBack).toHaveBeenCalled());
    });

    test('service field: a failed term keeps the saved service with a toast; no field without the server field', async () => {
        mockRoutes(serviceRoutes({ mode: 'days', days: 30 }, true));
        const view = renderWith(<ServiceEditScreen {...props({ ...params, serviceId: 's1' })} />);
        fireEvent.press(await screen.findByTestId('service-return-reminder-off'));
        fireEvent.press(screen.getByTestId('service-save'));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Услуга сохранена, а срок напоминания — нет. Попробуйте ещё раз.', 'error'));
        await waitFor(() => expect(mockGoBack).toHaveBeenCalled());
        view.unmount();

        mockRoutes(serviceRoutes(null));
        renderWith(<ServiceEditScreen {...props({ ...params, serviceId: 's1' })} />);
        expect(await screen.findByTestId('service-save')).toBeTruthy();
        await act(async () => undefined);
        expect(screen.queryByTestId('service-return-reminder')).toBeNull();
    });
});
