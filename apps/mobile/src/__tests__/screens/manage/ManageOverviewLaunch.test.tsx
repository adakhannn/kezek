import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@shared-client/api';

import { ALL_LAUNCH_STEPS, launchChecklistFixture } from '../../launchChecklistFixture';
import { createTestQueryClient } from '../../testQueryClient';
import { apiRequest } from '../../../lib/api';
import { resetCurrentBusiness } from '../../../screens/manage/currentBusiness';
import ManageOverviewScreen from '../../../screens/manage/overview/ManageOverviewScreen';
import type { DashboardOverview } from '../../../screens/manage/overview/overviewData';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/webLinks', () => ({ openWebAsCurrentUser: jest.fn(async () => undefined) }));

const mockNavigate = jest.fn();
// The screen's focus effect: the test calls it as coming back from another screen does.
const mockFocus: { effect?: () => void } = {};
const mockParams = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, popTo: mockNavigate, goBack: jest.fn() }),
    useFocusEffect: (effect: () => void) => { mockFocus.effect = effect; jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]); },
    useRoute: () => ({ params: mockParams }),
}));
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

function overview(overrides: Partial<DashboardOverview> = {}): DashboardOverview {
    return {
        staffApplications: { pending: 0 }, bizName: 'Low Fade', bizCity: null, formattedDate: '2026-11-26T06:00:00Z',
        timezone: 'Asia/Bishkek', bookingsToday: 0, staffActive: 0, servicesActive: 0, branchesCount: 0,
        launchChecklist: launchChecklistFixture(), needOnboarding: true, canAddSelfAsStaff: false,
        ratingScore: null, ratingConfigScope: null, ratingWeights: null,
        ...overrides,
    };
}

function serve(data: DashboardOverview, onPost?: (endpoint: string) => unknown) {
    api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
        if (endpoint === '/me/current-business') return { ok: true };
        if (endpoint === '/api/dashboard/overview') return { ok: true, data };
        if (options?.method === 'POST' && onPost) return onPost(endpoint);
        return { ok: true };
    });
}

const renderScreen = () => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <ManageOverviewScreen />
    </QueryClientProvider>,
);

jest.setTimeout(20000);
const route = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };
const LINK = 'https://kelchi.kg/b/low-fade';
/** Clients can book and call. */
const REQUIRED = ALL_LAUNCH_STEPS.slice(0, 6);

beforeEach(() => {
    jest.clearAllMocks();
    resetCurrentBusiness();
});

describe('owner home: the launch steps (launchPlan, the same rows as the website)', () => {
    test('a new business: the first step is open with its button, the others wait in one line each, and there is nothing else', async () => {
        serve(overview({ hadClients: false, bookingLink: LINK }));
        renderScreen();

        expect(await screen.findByTestId('overview-first-steps', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Сделайте эти шаги, и клиенты смогут записаться онлайн. Сделано 0 из 4')).toBeTruthy();
        expect(within(screen.getByTestId('overview-launch-branch')).getByText('Добавьте филиал и укажите часы работы.')).toBeTruthy();
        // Who does what and the schedules appear when there is somebody; the recommended steps wait until clients can book.
        for (const key of ['serviceStaff', 'staffSchedule', 'notifications']) expect(screen.queryByTestId(`overview-launch-${key}`)).toBeNull();

        fireEvent.press(screen.getByTestId('overview-launch-next'));
        expect(mockNavigate).toHaveBeenLastCalledWith('ManageBranchEdit', route);
        fireEvent.press(screen.getByTestId('overview-launch-services'));
        expect(mockNavigate).toHaveBeenLastCalledWith('ManageServiceEdit', route);
        fireEvent.press(screen.getByTestId('overview-launch-contacts'));
        expect(mockNavigate).toHaveBeenLastCalledWith('ManageSettings', route);

        // No zeros, no link that does not work yet, no shortcuts to the same screens.
        for (const id of ['overview-metric-bookingsToday', 'overview-booking-link', 'overview-quick-addStaff', 'overview-new-booking', 'overview-focus-cta']) {
            expect(screen.queryByTestId(id)).toBeNull();
        }
    });

    test('clients can book, nobody has come yet: the link opens the home, then what is recommended, «Новая запись» and the shortcuts', async () => {
        serve(overview({ hadClients: false, bookingLink: LINK, needOnboarding: false, branchesCount: 1, launchChecklist: launchChecklistFixture(REQUIRED) }));
        renderScreen();

        expect(await screen.findByText('Готово! Клиенты могут записаться', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByTestId('overview-booking-link-open')).toBeTruthy();
        expect(screen.getByText('Рекомендуем сделать')).toBeTruthy();
        expect(screen.queryByTestId('overview-launch-contacts')).toBeNull();
        fireEvent.press(screen.getByTestId('overview-launch-notifications'));
        expect(mockNavigate).toHaveBeenLastCalledWith('Main', { screen: 'Cabinet', params: { screen: 'Profile' } });
        fireEvent.press(screen.getByTestId('overview-new-booking'));
        expect(mockNavigate).toHaveBeenLastCalledWith('ManageNewBooking', route);
        expect(screen.getByTestId('overview-quick-addStaff')).toBeTruthy();
        expect(screen.queryByTestId('overview-metric-bookingsToday')).toBeNull();
    });

    test('pending applications are shown also while the setup is not finished', async () => {
        serve(overview({ hadClients: false, staffApplications: { pending: 2 } }));
        renderScreen();
        expect(await screen.findByTestId('overview-focus-applications', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Заявки сотрудников · 2')).toBeTruthy();
        expect(screen.getByTestId('overview-launch')).toBeTruthy();
    });

    test('a working business with a step left: only that step, above the numbers, and the shortcuts stay', async () => {
        serve(overview({ hadClients: true, branchesCount: 1, launchChecklist: launchChecklistFixture(['branch', 'services', 'staff', 'serviceStaff'], { staffSchedule: 1 }, true) }));
        renderScreen();
        expect(await screen.findByText('Закончите настройку', {}, { timeout: 5000 })).toBeTruthy();
        // Clients can book already: the steps do not promise that they will.
        expect(screen.getByText('Клиенты уже могут записаться. Осталось закончить настройку.')).toBeTruthy();
        expect(screen.queryByTestId('overview-launch-branch')).toBeNull();
        fireEvent.press(screen.getByTestId('overview-launch-staffSchedule'));
        expect(mockNavigate).toHaveBeenLastCalledWith('ManageStaffSchedule', { ...route, staffId: 'st1', staffName: 'Айгуль' });
        expect(screen.getByTestId('overview-metric-bookingsToday')).toBeTruthy();
        expect(screen.getByTestId('overview-quick-addStaff')).toBeTruthy();
    });

    test('«Сводка» opened again reads the numbers of today again, though the former ones are fresh', async () => {
        const client = createTestQueryClient();
        client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, staleTime: 5 * 60 * 1000 } });
        const done = { needOnboarding: false, branchesCount: 1, launchChecklist: launchChecklistFixture(ALL_LAUNCH_STEPS) };
        const show = () => render(<QueryClientProvider client={client}><ManageOverviewScreen /></QueryClientProvider>);
        const reads = () => api.mock.calls.filter(([endpoint]) => endpoint === '/api/dashboard/overview').length;
        serve(overview(done));
        const first = show();
        expect(await screen.findByTestId('manage-overview-screen', {}, { timeout: 5000 })).toBeTruthy();
        expect(reads()).toBe(1);
        first.unmount();
        show();
        await waitFor(() => expect(reads()).toBe(2));
    });

    test('a ready business sees only what is recommended; the list is gone when all seven steps are done', async () => {
        serve(overview({ needOnboarding: false, branchesCount: 1, launchChecklist: launchChecklistFixture(REQUIRED) }));
        const view = renderScreen();
        expect(await screen.findByText('Рекомендуем сделать', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('overview-launch-staff')).toBeNull();
        view.unmount();

        serve(overview({ needOnboarding: false, branchesCount: 1, launchChecklist: launchChecklistFixture(ALL_LAUNCH_STEPS) }));
        renderScreen();
        expect(await screen.findByTestId('manage-overview-screen', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('overview-launch')).toBeNull();
    });

    test('coming back after a step reads the list again while steps are left; a finished list is not read again', async () => {
        const reads = () => api.mock.calls.filter(([endpoint]) => endpoint === '/api/dashboard/overview').length;
        serve(overview());
        renderScreen();
        expect(await screen.findByText('Сделано 0 из 4', { exact: false }, { timeout: 5000 })).toBeTruthy();
        expect(reads()).toBe(1);

        serve(overview({ branchesCount: 1, launchChecklist: launchChecklistFixture(['branch']) }));
        act(() => mockFocus.effect?.());
        expect(await screen.findByText('Сделано 1 из 4', { exact: false }, { timeout: 5000 })).toBeTruthy();

        serve(overview({ branchesCount: 1, needOnboarding: false, launchChecklist: launchChecklistFixture(ALL_LAUNCH_STEPS) }));
        act(() => mockFocus.effect?.());
        await waitFor(() => expect(screen.queryByTestId('overview-launch')).toBeNull());
        const before = reads();
        act(() => mockFocus.effect?.());
        expect(reads()).toBe(before);
    });

    test('another business was opened on the website meanwhile: this one is chosen again and read once more', async () => {
        let reads = 0;
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint !== '/api/dashboard/overview') return { ok: true };
            reads += 1;
            if (reads === 1) throw new ApiError('Открыт другой бизнес', 409, { error: 'business_mismatch' });
            return { ok: true, data: overview() };
        });
        renderScreen();
        expect(await screen.findByTestId('overview-launch', {}, { timeout: 5000 })).toBeTruthy();
        expect(reads).toBe(2);
        expect(api).toHaveBeenCalledWith('/api/dashboard/overview', { headers: { 'X-Kezek-Biz-Id': 'biz-1' } });
        expect(api.mock.calls.filter(([endpoint]) => endpoint === '/me/current-business')).toHaveLength(2);
    });

    test('quick actions open the create forms', async () => {
        serve(overview({ needOnboarding: false, branchesCount: 1, launchChecklist: launchChecklistFixture(ALL_LAUNCH_STEPS) }));
        renderScreen();
        fireEvent.press(await screen.findByTestId('overview-quick-addStaff', {}, { timeout: 5000 }));
        expect(mockNavigate).toHaveBeenCalledWith('ManageStaffNew', route);
        fireEvent.press(screen.getByTestId('overview-quick-addService'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageServiceEdit', route);
    });

    test('«Я тоже работаю мастером»: shown while offered, one tap creates the card and reloads', async () => {
        const posts: string[] = [];
        serve(overview({ canAddSelfAsStaff: true, launchChecklist: launchChecklistFixture(['branch', 'services']) }), (endpoint) => {
            posts.push(endpoint);
            return { ok: true, data: { staff_id: 'card-1', status: 'created' } };
        });
        renderScreen();

        fireEvent.press(await screen.findByTestId('overview-launch-self-staff', {}, { timeout: 5000 }));
        await waitFor(() => expect(posts).toEqual(['/api/staff/self']));
        expect(mockShowToast).toHaveBeenCalledWith('Ваша карточка мастера готова. Вы по-прежнему владелец.', 'success');
        await waitFor(() => expect(api.mock.calls.filter(([endpoint]) => endpoint === '/api/dashboard/overview').length).toBeGreaterThan(1));
    });

    test('«Я тоже работаю мастером» is hidden when the owner has a card', async () => {
        serve(overview({ canAddSelfAsStaff: false, launchChecklist: launchChecklistFixture(['branch', 'services']) }));
        renderScreen();
        expect(await screen.findByTestId('overview-launch-staff', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('overview-launch-self-staff')).toBeNull();
    });
});
