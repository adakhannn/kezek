import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@shared-client/api';

import { apiRequest } from '../../../lib/api';
import BranchesScreen from '../../../screens/manage/catalog/BranchesScreen';
import ManageStaffListScreen from '../../../screens/manageStaff/ManageStaffListScreen';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/webLinks', () => ({ openWebAsCurrentUser: jest.fn() }));
jest.mock('../../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn(async () => undefined) }));

const mockNavigate = jest.fn();
let mockParams: Record<string, unknown> = {};
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
    useRoute: () => ({ params: mockParams }),
}));
const mockConfirm = jest.fn();
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const PARAMS = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };
const LIMITS = { launched: true, plan_code: 'studio', status: 'active', active_staff: 5, branches: 1, whatsapp_monthly: 150 };

const staffList = (planLimits: unknown, active = 2) => ({
    ok: true,
    data: {
        rows: [
            ...Array.from({ length: active }, (_, i) => ({ id: `a${i}`, full_name: `Мастер ${i}`, is_active: true, branch_id: 'b1', branches: null })),
            { id: 'off', full_name: 'Бакыт Уулу', is_active: false, branch_id: 'b1', branches: null },
        ],
        pendingInvitationStaffIds: [],
        staffApplications: null,
        business: { name: 'Low Fade', city: null },
        planLimits,
    },
});

const renderWithClient = (node: React.ReactElement) => render(
    <QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>,
);

jest.setTimeout(20000);

beforeEach(() => {
    jest.clearAllMocks();
    mockParams = { ...PARAMS };
    mockConfirm.mockResolvedValue(true);
});

describe('staff list and the plan', () => {
    test('after launch: «N из M» in the header, opening «Тариф»', async () => {
        api.mockImplementation(async () => staffList(LIMITS, 2) as never);
        renderWithClient(<ManageStaffListScreen />);
        const row = await screen.findByTestId('manage-staff-plan-limit', undefined, { timeout: 5000 });
        expect(screen.getByText('Активных мастеров: 2 из 5')).toBeTruthy();
        fireEvent.press(row);
        expect(mockNavigate).toHaveBeenCalledWith('ManageBilling', PARAMS);
    });

    test('over the limit the header warns', async () => {
        api.mockImplementation(async () => staffList({ ...LIMITS, active_staff: 2 }, 3) as never);
        renderWithClient(<ManageStaffListScreen />);
        expect(await screen.findByText('Активных мастеров больше, чем позволяет тариф: 3 из 2', undefined, { timeout: 5000 })).toBeTruthy();
    });

    test('before launch, without a limit or on an older server: no plan row', async () => {
        for (const planLimits of [{ ...LIMITS, launched: false }, { ...LIMITS, active_staff: null }, undefined, null]) {
            api.mockImplementation(async () => staffList(planLimits) as never);
            const view = renderWithClient(<ManageStaffListScreen />);
            expect(await screen.findByText('Мастер 0', undefined, { timeout: 5000 })).toBeTruthy();
            expect(screen.queryByTestId('manage-staff-plan-limit')).toBeNull();
            view.unmount();
        }
    });

    test('restoring a master over the limit (409 plan_limit) explains it and leads to «Тариф»', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/api/dashboard/staff') return staffList(LIMITS) as never;
            throw new ApiError('server text', 409, {
                ok: false, error: 'plan_limit', message: 'server text',
                details: { code: 'STAFF_LIMIT_REACHED', active: 5, limit: 5, plan: 'studio', upgrade_to: 'salon' },
            });
        });
        renderWithClient(<ManageStaffListScreen />);
        fireEvent.press(await screen.findByTestId('manage-staff-hidden', undefined, { timeout: 5000 }));
        fireEvent.press(screen.getByText('Восстановить'));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
            title: 'Лимит мастеров',
            message: 'Лимит активных мастеров на тарифе «Студия»: 5. Перейдите на тариф «Команда» или отключите мастера.',
            confirmLabel: 'Открыть тариф',
        })));
        await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('ManageBilling', PARAMS));
        expect(mockShowToast).not.toHaveBeenCalledWith(expect.anything(), 'error');
    });
});

describe('branches and the plan', () => {
    const navigation = { navigate: jest.fn(), goBack: jest.fn() };
    const props = { navigation, route: { key: 'k', name: 'ManageBranches', params: PARAMS } } as unknown as React.ComponentProps<typeof BranchesScreen>;
    const branches = (planLimits: unknown) => ({
        ok: true,
        data: {
            branches: [{ id: 'b1', name: 'Центр', address: 'Чуй 1', is_active: true }],
            branchLimit: 1, isSuperAdmin: false, canManageBranches: true, canCreateBranch: false,
            businessSlug: 'low-fade', businessName: 'Low Fade',
            businessContacts: { contact_phone: null, contact_whatsapp: null, contact_email: null, website_url: null },
            planLimits,
        },
    });

    test('after launch the limit notice names the plan and opens «Тариф»', async () => {
        api.mockResolvedValue(branches(LIMITS) as never);
        renderWithClient(<BranchesScreen {...props} />);
        expect(await screen.findByText('Использовано филиалов: 1 из 1', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Лимит филиалов на тарифе «Студия»: 1. Чтобы добавить филиал, смените тариф.')).toBeTruthy();
        fireEvent.press(screen.getByTestId('branches-plan-limit-open'));
        expect(navigation.navigate).toHaveBeenCalledWith('ManageBilling', PARAMS);
    });

    test('before launch the manual limit notice stays', async () => {
        api.mockResolvedValue(branches({ ...LIMITS, launched: false }) as never);
        renderWithClient(<BranchesScreen {...props} />);
        expect(await screen.findByText('Лимит филиалов достигнут', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText(/напишите команде Kelchi/)).toBeTruthy();
        expect(screen.queryByTestId('branches-plan-limit-open')).toBeNull();
    });
});
