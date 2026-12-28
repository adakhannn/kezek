import React from 'react';
import { Alert, Linking } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { defaultScheduler, notifyManager, onlineManager, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@shared-client/api';

import { ALL_LAUNCH_STEPS, launchChecklistFixture } from '../launchChecklistFixture';
import DashboardScreen from '../../screens/DashboardScreen';
import { availableManagerActions, feedPreview } from '../../screens/dashboard/managerBookings';
import { apiRequest } from '../../lib/api';
import { resetCurrentBusiness } from '../../screens/manage/currentBusiness';
import { isLaunching } from '../../screens/manage/overview/overviewData';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'owner-1' } }) }));

const mockNavigate = jest.fn();
// The last effect of the screen's focus: the test calls it as coming back to the tab does.
const mockFocus: { effect?: () => void } = {};
jest.mock('@react-navigation/native', () => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    return {
        useNavigation: () => ({ navigate: mockNavigate }),
        useFocusEffect: (effect: () => void) => { mockFocus.effect = effect; useEffect(effect, [effect]); },
    };
});

const mockConfirm = jest.fn();
const mockShowToast = jest.fn();
jest.mock('../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

const BIZ = { id: 'biz-1', name: 'Low Fade', slug: 'low-fade', address: 'Ош', phones: ['+996555000111'], tz: 'Asia/Bishkek', role: 'owner' };
const OTHER = { id: 'biz-2', name: 'Barber One', slug: 'barber-one', address: null, phones: null, tz: 'Asia/Bishkek', role: 'admin' };

const booking = (id: string, values: Record<string, unknown> = {}) => ({
    id, status: 'hold', start_at: '2030-01-01T05:00:00Z', end_at: '2030-01-01T05:30:00Z',
    client_name: 'Айбек', client_phone: '+996555123456', service: { name_ru: 'Стрижка' },
    staff_name: 'Мастер Азамат', branch_name: 'Центр', ...values,
});

type Routes = { businesses?: unknown[]; bookings?: Record<string, unknown[]>; fail?: string; overview?: () => unknown };

function mockApi(routes: Routes) {
    api.mockImplementation(async (endpoint: string) => {
        if (routes.fail && endpoint.startsWith(routes.fail)) throw Object.assign(new Error('Ошибка сервера'), { status: 500 });
        if (endpoint === '/api/mobile/manager/businesses') return { ok: true, data: routes.businesses ?? [] };
        if (endpoint === '/api/dashboard/overview' && routes.overview) return { ok: true, data: routes.overview() };
        if (endpoint.startsWith('/api/mobile/manager/bookings')) {
            const params = new URLSearchParams(endpoint.split('?')[1]);
            const rows = routes.bookings?.[`${params.get('bizId')}:${params.get('scope')}`] ?? [];
            return { ok: true, data: rows, timezone: 'Asia/Bishkek', page: { offset: 0, limit: 30, has_more: false, next_offset: null } };
        }
        return { ok: true };
    });
}

const renderScreen = () => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <DashboardScreen />
    </QueryClientProvider>,
);

beforeEach(() => {
    jest.clearAllMocks();
    mockConfirm.mockResolvedValue(true);
});

describe('DashboardScreen (O1)', () => {
    test('someone who manages no business sees the not-owner state', async () => {
        mockApi({ businesses: [] });
        renderScreen();
        expect(await screen.findByText('Вы не являетесь владельцем бизнеса')).toBeTruthy();
    });

    test('a failed businesses read is an error with retry, not "no business"', async () => {
        mockApi({ fail: '/api/mobile/manager/businesses' });
        renderScreen();
        expect(await screen.findByText('Не удалось загрузить раздел «Бизнес»')).toBeTruthy();
        expect(screen.getByText('Повторить')).toBeTruthy();
    });

    test('opened without a connection an owner is not told that they own nothing; the connection brings the business (B-099)', async () => {
        onlineManager.setOnline(false);
        try {
            api.mockRejectedValue(new TypeError('Network request failed'));
            renderScreen();
            expect(await screen.findByText('Не удалось загрузить раздел «Бизнес»')).toBeTruthy();
            expect(screen.queryByText('Вы не являетесь владельцем бизнеса')).toBeNull();
            mockApi({ businesses: [BIZ] });
            act(() => onlineManager.setOnline(true));
            expect(await screen.findByText('Low Fade')).toBeTruthy();
        } finally {
            onlineManager.setOnline(true);
        }
    });

    test('shows today\'s bookings of the business with client, master and contact actions; upcoming on the other tab', async () => {
        mockApi({ businesses: [BIZ], bookings: {
            'biz-1:today': [booking('b-today')],
            'biz-1:upcoming': [booking('b-later', { status: 'confirmed', service: { name_ru: 'Борода' } })],
        } });
        renderScreen();

        expect(await screen.findByText('Стрижка')).toBeTruthy();
        expect(screen.getByText('Low Fade')).toBeTruthy();
        expect(screen.getByText('Владелец')).toBeTruthy();
        expect(screen.getByText('Клиент: Айбек')).toBeTruthy();
        expect(screen.getByText('Мастер: Мастер Азамат')).toBeTruthy();
        expect(screen.getByText('+996 555 123 456')).toBeTruthy();
        expect(screen.getByText('Позвонить')).toBeTruthy();
        expect(screen.getByText('В ожидании')).toBeTruthy();
        expect(screen.getByText('Открыть веб-кабинет')).toBeTruthy();
        expect(screen.getByText('Выйти из аккаунта')).toBeTruthy();

        fireEvent.press(screen.getByText('Предстоящие'));
        expect(await screen.findByText('Борода')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/mobile/manager/bookings?bizId=biz-1&scope=upcoming&limit=30&offset=0');
    });

    test('the day comes first: «Новая запись», three visits with «Показать все», then the sections', async () => {
        resetCurrentBusiness();
        const visits = ['b-1', 'b-2', 'b-3', 'b-4', 'b-5'].map((id, index) => booking(id, { status: 'confirmed', start_at: `2030-01-01T0${index + 1}:00:00Z`, end_at: `2030-01-01T0${index + 1}:30:00Z` }));
        mockApi({ businesses: [BIZ], bookings: { 'biz-1:today': visits } });
        renderScreen();
        expect(await screen.findByTestId('manager-booking-b-3')).toBeTruthy();
        expect(screen.queryByTestId('manager-booking-b-4')).toBeNull();
        const order = screen.getAllByTestId(/^(dashboard-new-booking|manager-booking-b-1|manage-menu)$/).map((node) => node.props.testID);
        expect([...new Set(order)]).toEqual(['dashboard-new-booking', 'manager-booking-b-1', 'manage-menu']);

        fireEvent.press(screen.getByTestId('manager-feed-show-all'));
        expect(screen.getByTestId('manager-booking-b-5')).toBeTruthy();
        expect(screen.queryByTestId('manager-feed-show-all')).toBeNull();

        fireEvent.press(screen.getByTestId('dashboard-new-booking'));
        await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('ManageNewBooking', { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' }));
    });

    test('a business clients cannot book yet: the next setup step stands in place of «Новая запись» and moves on after a return', async () => {
        resetCurrentBusiness();
        const overview = (done: Parameters<typeof launchChecklistFixture>[0]) => {
            const launchChecklist = launchChecklistFixture(done);
            return { bookingsToday: 0, launchChecklist, needOnboarding: !launchChecklist.ready };
        };
        let state = overview([]);
        mockApi({ businesses: [BIZ], overview: () => state });
        renderScreen();

        expect(await screen.findByTestId('dashboard-setup')).toBeTruthy();
        expect(screen.queryByTestId('dashboard-new-booking')).toBeNull();
        expect(screen.getByText('Запуск онлайн-записи · Сделано 0 из 3')).toBeTruthy();
        expect(screen.getByText('Филиал и часы работы')).toBeTruthy();
        fireEvent.press(screen.getByTestId('dashboard-setup-next'));
        await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('ManageBranchEdit', { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' }));
        fireEvent.press(screen.getByTestId('dashboard-setup-all'));
        await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('ManageOverview', { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' }));

        // The branch was added on its own screen: coming back shows the next step, then the button once clients can book.
        state = overview(['branch']);
        act(() => mockFocus.effect?.());
        expect(await screen.findByText('Добавьте хотя бы одну услугу с ценой и длительностью.')).toBeTruthy();
        state = overview(['branch', 'services', 'staff', 'serviceStaff', 'staffSchedule']);
        act(() => mockFocus.effect?.());
        expect(await screen.findByTestId('dashboard-new-booking')).toBeTruthy();
        expect(screen.queryByTestId('dashboard-setup')).toBeNull();
    });

    test('a working business with a new master without a schedule keeps «Новая запись» on a quiet day', async () => {
        const launchChecklist = launchChecklistFixture(['branch', 'services', 'staff', 'serviceStaff'], { staffSchedule: 1 }, true);
        mockApi({ businesses: [BIZ], overview: () => ({ bookingsToday: 0, launchChecklist, needOnboarding: true }) });
        renderScreen();
        expect(await screen.findByText('Сегодня записей нет')).toBeTruthy();
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/overview', { headers: { 'X-Kezek-Biz-Id': 'biz-1' } }));
        expect(screen.getByTestId('dashboard-new-booking')).toBeTruthy();
        expect(screen.queryByTestId('dashboard-setup')).toBeNull();
        expect(screen.queryByTestId('overview-booking-link')).toBeNull();
    });

    test('clients can book and nobody has come yet: the link to send opens the day until somebody books', async () => {
        resetCurrentBusiness();
        const link = 'https://kelchi.kg/b/low-fade/booking';
        const overview = (done: Parameters<typeof launchChecklistFixture>[0], hadClients: boolean) => {
            const launchChecklist = launchChecklistFixture(done);
            return { bookingsToday: 0, launchChecklist, needOnboarding: !launchChecklist.ready, bookingLink: link, hadClients };
        };
        let state = overview([], false);
        mockApi({ businesses: [BIZ], overview: () => state });
        renderScreen();
        expect(await screen.findByTestId('dashboard-setup')).toBeTruthy();
        expect(screen.queryByTestId('overview-booking-link')).toBeNull();
        expect(isLaunching('biz-1')).toBe(true);

        state = overview(ALL_LAUNCH_STEPS.slice(0, 5), false);
        act(() => mockFocus.effect?.());
        expect((await screen.findByTestId('overview-booking-link-url')).props.children).toBe(link);
        expect(screen.getByText('Готово! Клиенты могут записаться')).toBeTruthy();
        expect(screen.getByTestId('overview-booking-link-open')).toBeTruthy();
        expect(screen.getByTestId('dashboard-new-booking')).toBeTruthy();
        // It has been told here: the next save does not tell it once more.
        expect(isLaunching('biz-1')).toBe(false);

        // The first booking is for tomorrow, today stays empty: coming back shows the usual day.
        state = overview(ALL_LAUNCH_STEPS.slice(0, 5), true);
        act(() => mockFocus.effect?.());
        await waitFor(() => expect(screen.queryByTestId('overview-booking-link')).toBeNull());
        expect(screen.getByTestId('dashboard-new-booking')).toBeTruthy();
    });

    test('another business is open on the website: its steps are not shown under this name, and that choice stays', async () => {
        mockApi({ businesses: [BIZ], overview: () => { throw new ApiError('Открыт другой бизнес', 409, { error: 'business_mismatch' }); } });
        renderScreen();
        expect(await screen.findByText('Сегодня записей нет')).toBeTruthy();
        await waitFor(() => expect(api.mock.calls.some(([endpoint]) => endpoint === '/api/dashboard/overview')).toBe(true));
        expect(screen.getByTestId('dashboard-new-booking')).toBeTruthy();
        expect(screen.queryByTestId('dashboard-setup')).toBeNull();
        expect(api.mock.calls.some(([endpoint, options]) => endpoint === '/me/current-business' && options?.method === 'POST')).toBe(false);
    });

    describe('a busy day of several pages', () => {
        const past = (id: string) => booking(id, { status: 'paid', start_at: '2020-01-01T05:00:00Z', end_at: '2020-01-01T05:30:00Z' });
        const servePages = (pages: Record<string, unknown[] | 'fail'>) => api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/api/mobile/manager/businesses') return { ok: true, data: [BIZ] };
            if (!endpoint.startsWith('/api/mobile/manager/bookings')) return { ok: true };
            const offset = Number(new URLSearchParams(endpoint.split('?')[1]).get('offset'));
            const rows = pages[offset];
            if (rows === 'fail') throw Object.assign(new Error('Ошибка сервера'), { status: 500 });
            const next = offset + 30 in pages ? offset + 30 : null;
            return { ok: true, data: rows, timezone: 'Asia/Bishkek', page: { offset, limit: 30, has_more: next !== null, next_offset: next } };
        });
        const offsets = () => api.mock.calls.filter(([endpoint]) => endpoint.startsWith('/api/mobile/manager/bookings')).map(([endpoint]) => new URLSearchParams(endpoint.split('?')[1]).get('offset'));

        test('with the first pages behind, the next ones are read until the nearest visits are there', async () => {
            const ahead = ['b-1', 'b-2', 'b-3'].map((id) => booking(id, { status: 'confirmed' }));
            servePages({ 0: [past('p-1'), past('p-2'), past('p-3')], 30: [past('p-4'), past('p-5')], 60: ahead, 90: [booking('b-later')] });
            renderScreen();
            expect(await screen.findByTestId('manager-booking-b-1')).toBeTruthy();
            expect(screen.getByTestId('manager-booking-b-3')).toBeTruthy();
            expect(screen.queryByTestId('manager-booking-p-5')).toBeNull();
            expect(offsets()).toEqual(['0', '30', '60']);
        });

        test('a page that comes before the screen has drawn the wait for it does not stop the reading halfway', async () => {
            // The news of a query reaches the screen late, so «reading» and «read» come as one, as they do when the phone is busy.
            notifyManager.setScheduler((tell) => setTimeout(tell, 20));
            try {
                servePages({ 0: [past('p-1'), past('p-2'), past('p-3')], 30: [past('p-4')], 60: [past('p-5')], 90: [booking('b-1')] });
                renderScreen();
                expect(await screen.findByTestId('manager-booking-b-1')).toBeTruthy();
                expect(offsets()).toEqual(['0', '30', '60', '90']);
            } finally {
                notifyManager.setScheduler(defaultScheduler);
            }
        });

        test('a page that could not be read is not asked for again and again', async () => {
            servePages({ 0: [past('p-1')], 30: 'fail' });
            renderScreen();
            expect(await screen.findByTestId('manager-booking-p-1')).toBeTruthy();
            await waitFor(() => expect(offsets()).toEqual(['0', '30']));
            await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
            expect(offsets()).toEqual(['0', '30']);
        });
    });

    test('a business with visits today is not asked about its setup', async () => {
        mockApi({ businesses: [BIZ], bookings: { 'biz-1:today': [booking('b-1')] } });
        renderScreen();
        expect(await screen.findByTestId('manager-booking-b-1')).toBeTruthy();
        expect(screen.getByTestId('dashboard-new-booking')).toBeTruthy();
        expect(api.mock.calls.some(([endpoint]) => endpoint === '/api/dashboard/overview')).toBe(false);
    });

    test('a visit from the live queue says so in the feed', async () => {
        mockApi({ businesses: [BIZ], bookings: { 'biz-1:today': [booking('b-time'), booking('b-queue', { status: 'confirmed', walk_in: true })] } });
        renderScreen();
        expect((await screen.findByTestId('manager-walk-in-b-queue')).props.children).toBe('Живая очередь');
        expect(screen.queryByTestId('manager-walk-in-b-time')).toBeNull();
    });

    test('confirm calls the Bearer-capable confirm endpoint and reloads the feed', async () => {
        mockApi({ businesses: [BIZ], bookings: { 'biz-1:today': [booking('b-1')] } });
        renderScreen();

        fireEvent.press(await screen.findByText('Подтвердить'));

        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/bookings/b-1/confirm', { method: 'POST' }));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Запись подтверждена', 'success'));
        const feedReads = api.mock.calls.filter(([endpoint]) => endpoint.startsWith('/api/mobile/manager/bookings'));
        expect(feedReads.length).toBeGreaterThanOrEqual(2);
    });

    test('cancel asks why: nothing is sent without a reason or after «Не отменять», the chosen reason goes with the cancellation', async () => {
        mockApi({ businesses: [BIZ], bookings: { 'biz-1:today': [booking('b-1', { status: 'confirmed' })] } });
        renderScreen();

        fireEvent.press(await screen.findByText('Отменить'));

        expect(await screen.findByText('Почему отменяете запись?')).toBeTruthy();
        fireEvent.press(screen.getByTestId('cancel-reason-submit'));
        fireEvent.press(screen.getByTestId('cancel-reason-keep'));
        await waitFor(() => expect(screen.queryByTestId('cancel-reason-sheet')).toBeNull());
        expect(api).not.toHaveBeenCalledWith('/api/bookings/b-1/cancel', expect.anything());

        fireEvent.press(screen.getByText('Отменить'));
        fireEvent.press(await screen.findByText('Клиент попросил'));
        fireEvent.press(screen.getByTestId('cancel-reason-submit'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/bookings/b-1/cancel', expect.objectContaining({
            method: 'POST', body: JSON.stringify({ reason_code: 'client_asked' }),
        })));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Запись отменена', 'success'));
    });

    test('attendance of a started booking is marked through mark-attendance; a server refusal is shown', async () => {
        mockApi({ businesses: [BIZ], bookings: { 'biz-1:today': [booking('b-past', { status: 'confirmed', start_at: '2020-01-01T05:00:00Z', end_at: '2020-01-01T05:30:00Z' })] } });
        renderScreen();

        fireEvent.press(await screen.findByText('Не пришёл'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/bookings/b-past/mark-attendance', expect.objectContaining({
            method: 'POST', body: JSON.stringify({ attended: false }),
        })));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Отмечено: клиент не пришёл', 'success'));

        api.mockImplementationOnce(async () => { throw Object.assign(new Error('Доступ запрещен'), { status: 403 }); });
        fireEvent.press(await screen.findByText('Пришёл'));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('У вас недостаточно прав для этого действия.', 'error'));
    });

    test('tapping a booking opens its business card; several businesses can be switched', async () => {
        mockApi({ businesses: [BIZ, OTHER], bookings: { 'biz-1:today': [booking('b-1')], 'biz-2:today': [booking('b-2', { service: { name_ru: 'Укладка' } })] } });
        renderScreen();

        fireEvent.press(await screen.findByTestId('manager-booking-b-1'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageBookingDetails', { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek', bookingId: 'b-1' });

        fireEvent.press(screen.getByText('Barber One'));
        expect(await screen.findByText('Укладка')).toBeTruthy();
        expect(screen.getByText('Администратор')).toBeTruthy();
    });

    test('an empty day and a failed feed read are told apart', async () => {
        mockApi({ businesses: [BIZ] });
        renderScreen();
        expect(await screen.findByText('Сегодня записей нет')).toBeTruthy();

        mockApi({ businesses: [BIZ], fail: '/api/mobile/manager/bookings' });
        fireEvent.press(screen.getByText('Предстоящие'));
        expect(await screen.findByText('Не удалось загрузить записи бизнеса')).toBeTruthy();
    });

    test('opens the web dashboard through a one-time handoff, never with the app tokens', async () => {
        const openUrl = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
        mockApi({ businesses: [BIZ] });
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/auth/web-handoff') return { ok: true, url: 'https://kelchi.kg/auth/handoff?code=one-time-code' };
            if (endpoint === '/api/mobile/manager/businesses') return { ok: true, data: [BIZ] };
            return { ok: true, data: [], page: { next_offset: null } };
        });
        renderScreen();
        fireEvent.press(await screen.findByText('Открыть веб-кабинет'));

        await waitFor(() => expect(openUrl).toHaveBeenCalledWith('https://kelchi.kg/auth/handoff?code=one-time-code'));
        expect(api).toHaveBeenCalledWith('/auth/web-handoff', { method: 'POST', body: JSON.stringify({ next: '/select-business' }) });
    });

    test('refuses to open anything but the handoff page', async () => {
        const openUrl = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/auth/web-handoff') return { ok: true, url: 'https://evil.example/phish' };
            if (endpoint === '/api/mobile/manager/businesses') return { ok: true, data: [BIZ] };
            return { ok: true, data: [], page: { next_offset: null } };
        });
        renderScreen();
        fireEvent.press(await screen.findByText('Открыть веб-кабинет'));

        await waitFor(() => expect(alert).toHaveBeenCalled());
        expect(openUrl).not.toHaveBeenCalled();
    });

    test('the hub lists the management sections; the full bookings open after the business is made current', async () => {
        resetCurrentBusiness();
        mockApi({ businesses: [BIZ] });
        renderScreen();

        for (const key of ['overview', 'bookings', 'finance', 'analytics', 'roleApplications', 'visitPackages']) {
            expect(await screen.findByTestId(`manage-${key}`)).toBeTruthy();
        }
        fireEvent.press(screen.getByText('Все записи'));
        await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('ManageBookings', { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' }));
        expect(api).toHaveBeenCalledWith('/me/current-business', expect.objectContaining({ method: 'POST', body: JSON.stringify({ bizId: 'biz-1' }) }));
    });

    test('«Помощник» is a section only when its quota answers enabled; it opens with the business', async () => {
        resetCurrentBusiness();
        mockApi({ businesses: [BIZ] });
        const { unmount } = renderScreen();
        expect(await screen.findByTestId('manage-overview')).toBeTruthy();
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/assistant/quota', { headers: { 'X-Kezek-Biz-Id': 'biz-1' } }));
        // `{ ok: true }` without `enabled`: the deployment or the plan has it off.
        expect(screen.queryByTestId('manage-assistant')).toBeNull();
        unmount();

        resetCurrentBusiness();
        const base = api.getMockImplementation()!;
        api.mockImplementation(async (endpoint: string, options?: unknown) => (endpoint === '/api/dashboard/assistant/quota'
            ? { ok: true, enabled: true, used: 2, quota: 50, plan_code: null, resets_at: null, exhausted_reason: null }
            : base(endpoint, options as never)));
        renderScreen();
        fireEvent.press(await screen.findByTestId('manage-assistant'));
        await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('ManageAssistant', { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' }));
    });

    test('a failed quota read keeps «Помощник» hidden', async () => {
        resetCurrentBusiness();
        mockApi({ businesses: [BIZ], fail: '/api/dashboard/assistant/quota' });
        renderScreen();
        expect(await screen.findByTestId('manage-overview')).toBeTruthy();
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/assistant/quota', { headers: { 'X-Kezek-Biz-Id': 'biz-1' } }));
        expect(screen.queryByTestId('manage-assistant')).toBeNull();
    });

    test('another business current on the website (409 business_mismatch): the tile stays, opening it makes ours current', async () => {
        resetCurrentBusiness();
        mockApi({ businesses: [BIZ] });
        const base = api.getMockImplementation()!;
        api.mockImplementation(async (endpoint: string, options?: unknown) => {
            if (endpoint === '/api/dashboard/assistant/quota') {
                throw new ApiError('Открыт другой бизнес', 409, { ok: false, error: 'business_mismatch' });
            }
            return base(endpoint, options as never);
        });
        renderScreen();
        fireEvent.press(await screen.findByTestId('manage-assistant'));
        await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('ManageAssistant', { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' }));
        expect(api).toHaveBeenCalledWith('/me/current-business', expect.objectContaining({ body: JSON.stringify({ bizId: 'biz-1' }) }));
    });

    test('until the server names the current business nothing is read or chosen for the first one', async () => {
        mockApi({ businesses: [BIZ, OTHER] });
        const routes = api.getMockImplementation()!;
        let nameCurrent: (value: unknown) => void = () => undefined;
        api.mockImplementation((endpoint, options) => endpoint === '/me/current-business' && options?.method !== 'POST'
            ? new Promise((resolve) => { nameCurrent = resolve as (value: unknown) => void; })
            : routes(endpoint, options));
        renderScreen();
        await waitFor(() => expect(api).toHaveBeenCalledWith('/me/current-business'));
        expect(screen.queryByText('Low Fade')).toBeNull();

        nameCurrent({ ok: true, data: { currentBizId: 'biz-2' } });
        expect((await screen.findAllByText('Barber One')).length).toBeGreaterThan(0);
        const forFirst = api.mock.calls.filter(([endpoint, options]) => endpoint.includes('biz-1') || String(options?.body ?? '').includes('biz-1'));
        expect(forFirst).toEqual([]);
    });
});

describe('feedPreview', () => {
    const day = [9, 10, 11, 12, 13].map((hour) => ({ id: hour, end_at: `2030-01-01T${String(hour).padStart(2, '0')}:30:00Z` }));
    test.each([
        ['08:00', [9, 10, 11]],
        ['10:15', [10, 11, 12]],
        ['12:00', [11, 12, 13]],
        ['20:00', [11, 12, 13]],
    ])('at %s: %j', (time, expected) => {
        expect(feedPreview(day, new Date(`2030-01-01T${time}:00Z`), 3).map((item) => item.id)).toEqual(expected);
    });
    test('a short day is shown whole', () => {
        expect(feedPreview(day.slice(0, 2), new Date('2030-01-01T20:00:00Z'), 3)).toHaveLength(2);
        expect(feedPreview([], new Date(), 3)).toEqual([]);
    });
});

describe('availableManagerActions', () => {
    const now = new Date('2030-01-01T06:00:00Z');
    test.each([
        ['hold', '2030-01-01T07:00:00Z', ['confirm', 'cancel']],
        ['hold', '2030-01-01T05:00:00Z', ['confirm', 'attended', 'no_show', 'cancel']],
        ['confirmed', '2030-01-01T07:00:00Z', ['cancel']],
        ['confirmed', '2030-01-01T06:00:00Z', ['attended', 'no_show', 'cancel']],
        ['paid', '2030-01-01T05:00:00Z', []],
        ['no_show', '2030-01-01T05:00:00Z', []],
        ['cancelled', '2030-01-01T07:00:00Z', []],
    ] as const)('%s starting %s: %j', (status, start, expected) => {
        expect(availableManagerActions({ status, start_at: start }, now)).toEqual(expected);
    });
});
