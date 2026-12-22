import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { ALL_LAUNCH_STEPS, launchChecklistFixture } from '../../launchChecklistFixture';
import { createTestQueryClient } from '../../testQueryClient';
import { apiRequest } from '../../../lib/api';
import { resetCurrentBusiness } from '../../../screens/manage/currentBusiness';
import ManageOverviewScreen from '../../../screens/manage/overview/ManageOverviewScreen';
import type { DashboardOverview } from '../../../screens/manage/overview/overviewData';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/webLinks', () => ({ openWebAsCurrentUser: jest.fn(async () => undefined) }));

const mockNavigate = jest.fn();
const mockParams = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, popTo: mockNavigate, goBack: jest.fn() }),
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

beforeEach(() => {
    jest.clearAllMocks();
    resetCurrentBusiness();
});

describe('owner home: the launch checklist (same steps as the website)', () => {
    test('an empty business: seven tappable steps, no «Готово», no calendar step', async () => {
        serve(overview());
        renderScreen();

        expect(await screen.findByTestId('overview-launch', {}, { timeout: 5000 })).toBeTruthy();
        for (const key of ALL_LAUNCH_STEPS) expect(screen.getByTestId(`overview-launch-${key}`)).toBeTruthy();
        expect(screen.queryByTestId('overview-launch-ready')).toBeNull();
        expect(screen.queryByText(/Проверьте «Календарь»/)).toBeNull();
        expect(screen.getByText('Филиал и часы работы')).toBeTruthy();
        expect(screen.getByText('Рекомендуем · Укажите телефон, чтобы клиенты могли вам позвонить.')).toBeTruthy();

        fireEvent.press(screen.getByTestId('overview-launch-branch'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageBranchEdit', route);
        fireEvent.press(screen.getByTestId('overview-launch-staffSchedule'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageStaffSchedule', { ...route, staffId: 'st1', staffName: 'Айгуль' });
        fireEvent.press(screen.getByTestId('overview-launch-notifications'));
        expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Cabinet', params: { screen: 'Profile' } });

        // The focus opens the first unfinished step.
        fireEvent.press(screen.getByTestId('overview-focus-cta'));
        expect(mockNavigate).toHaveBeenLastCalledWith('ManageBranchEdit', route);
    });

    test('«Готово» once steps 1–5 are done; the checklist is hidden when all seven are', async () => {
        serve(overview({ needOnboarding: false, branchesCount: 1, launchChecklist: launchChecklistFixture(['branch', 'services', 'staff', 'serviceStaff', 'staffSchedule']) }));
        const view = renderScreen();
        expect(await screen.findByTestId('overview-launch-ready', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Готово')).toBeTruthy();
        view.unmount();

        serve(overview({ needOnboarding: false, branchesCount: 1, launchChecklist: launchChecklistFixture(ALL_LAUNCH_STEPS) }));
        renderScreen();
        expect(await screen.findByTestId('manage-overview-screen', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('overview-launch')).toBeNull();
    });

    test('quick actions open the create forms; «Добавить филиал» only without a branch', async () => {
        serve(overview());
        const view = renderScreen();
        fireEvent.press(await screen.findByTestId('overview-quick-addStaff', {}, { timeout: 5000 }));
        expect(mockNavigate).toHaveBeenCalledWith('ManageStaffNew', route);
        fireEvent.press(screen.getByTestId('overview-quick-addService'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageServiceEdit', route);
        fireEvent.press(screen.getByTestId('overview-quick-addBranch'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageBranchEdit', route);
        view.unmount();

        serve(overview({ branchesCount: 1 }));
        renderScreen();
        expect(await screen.findByTestId('overview-quick-addStaff', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('overview-quick-addBranch')).toBeNull();
    });

    test('«Я сам работаю мастером»: shown while offered, one tap creates the card and reloads', async () => {
        const posts: string[] = [];
        serve(overview({ canAddSelfAsStaff: true }), (endpoint) => {
            posts.push(endpoint);
            return { ok: true, data: { staff_id: 'card-1', status: 'created' } };
        });
        renderScreen();

        fireEvent.press(await screen.findByTestId('overview-launch-self-staff', {}, { timeout: 5000 }));
        await waitFor(() => expect(posts).toEqual(['/api/staff/self']));
        expect(mockShowToast).toHaveBeenCalledWith('Ваша карточка мастера готова. Вы по-прежнему владелец.', 'success');
        await waitFor(() => expect(api.mock.calls.filter(([endpoint]) => endpoint === '/api/dashboard/overview').length).toBeGreaterThan(1));
    });

    test('«Я сам работаю мастером» is hidden when the owner has a card', async () => {
        serve(overview({ canAddSelfAsStaff: false }));
        renderScreen();
        expect(await screen.findByTestId('overview-launch-staff', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('overview-launch-self-staff')).toBeNull();
    });
});
