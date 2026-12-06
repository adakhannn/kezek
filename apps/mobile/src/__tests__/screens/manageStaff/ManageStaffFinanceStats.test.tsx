import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import ManageFinanceStaffScreen from '../../../screens/manage/finance/ManageFinanceStaffScreen';
import ManageStaffFinanceStatsScreen from '../../../screens/manageStaff/ManageStaffFinanceStatsScreen';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn(async () => undefined) }));

const mockReplace = jest.fn();
let mockParams: Record<string, unknown> = {};
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: jest.fn(), replace: mockReplace, goBack: jest.fn() }),
    useRoute: () => ({ params: mockParams }),
}));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

const stats = (overrides: Record<string, unknown> = {}) => ({
    period: 'month', dateFrom: '2026-11-01', dateTo: '2026-11-30', staffName: 'Азамат',
    shiftsCount: 0, openShiftsCount: 0, closedShiftsCount: 0,
    totalAmount: 10000, totalMaster: 6000, totalSalon: 6000, totalConsumables: 2000,
    totalLateMinutes: 0, totalClients: 0, totalBaseMasterShare: 6000, totalBaseSalonShare: 6000,
    totalGuaranteedAmount: 0, hasGuaranteedPayment: false, shifts: [],
    ...overrides,
});

const statsCalls = () => api.mock.calls.map(([endpoint]) => endpoint).filter((endpoint) => endpoint.includes('/finance/stats'));

const renderWithClient = (node: React.ReactElement) => render(
    <QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>,
);

beforeEach(() => {
    jest.clearAllMocks();
    mockParams = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek', staffId: 'staff-1', staffName: 'Азамат' };
    api.mockImplementation(async (endpoint: string) => {
        if (endpoint.includes('/finance/stats')) return { ok: true, data: { stats: stats() } };
        if (endpoint.includes('/finance/audit-log')) return { ok: true, data: { entries: [] } };
        return { ok: true };
    });
});

describe('one master\'s finance stats for the owner: one route', () => {
    test('the old Finance route replaces itself with the staff stats screen and its params', () => {
        mockParams = { bizId: 'biz-1', bizName: 'Low Fade', tz: null, staffId: 'staff-1', staffName: null };
        renderWithClient(<ManageFinanceStaffScreen />);
        expect(mockReplace).toHaveBeenCalledWith('ManageStaffFinanceStats', {
            bizId: 'biz-1', bizName: 'Low Fade', tz: null, staffId: 'staff-1', staffName: undefined,
        });
    });

    test('opened from Finance it starts on the period shown there, with the master\'s period picker', async () => {
        mockParams = { ...mockParams, period: 'month', date: '2026-11-15' };
        renderWithClient(<ManageStaffFinanceStatsScreen />);

        await waitFor(() => expect(statsCalls()).toEqual(['/api/dashboard/staff/staff-1/finance/stats?period=month&date=2026-11']));
        expect(await screen.findByTestId('finance-period')).toBeTruthy();
        // The stepper moves by the chosen period, as on the master's own statistics.
        fireEvent.press(await screen.findByTestId('finance-anchor-next'));
        await waitFor(() => expect(statsCalls()).toContain('/api/dashboard/staff/staff-1/finance/stats?period=month&date=2026-12'));
    });

    test('without a period it is today\'s day report', async () => {
        renderWithClient(<ManageStaffFinanceStatsScreen />);
        await waitFor(() => expect(statsCalls()).toEqual(['/api/dashboard/staff/staff-1/finance/stats?period=day']));
    });
});

describe('owner period stats: percents of turnover (docs/FINANCE_RULES.md)', () => {
    test('turnover is services only; «Мастеру» and «Салону» are percents of it, consumables shown on top', async () => {
        renderWithClient(<ManageStaffFinanceStatsScreen />);
        // 10 000 services + 2 000 consumables; 6 000 to the master, 6 000 to the salon.
        expect(await screen.findByText('Оборот')).toBeTruthy();
        expect(screen.getAllByText(/^10\s000 сом$/).length).toBeGreaterThan(0);
        expect(screen.getByText('Мастеру')).toBeTruthy();
        expect(screen.getByText('Салону')).toBeTruthy();
        expect(screen.getAllByText('60.0% · от оборота')).toHaveLength(2);
        expect(screen.queryByText('50.0% · от оборота')).toBeNull();
    });
});
