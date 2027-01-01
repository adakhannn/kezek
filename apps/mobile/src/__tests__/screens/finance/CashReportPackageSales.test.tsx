import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import { resetCurrentBusiness } from '../../../screens/manage/currentBusiness';
import ManageCashReportScreen from '../../../screens/manage/finance/ManageCashReportScreen';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
    useRoute: () => ({ params: { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' } }),
}));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

jest.setTimeout(20000);

beforeEach(() => {
    api.mockReset();
    resetCurrentBusiness();
});

const branch = (overrides: Record<string, unknown>) => ({
    branchId: 'br-1', branchName: 'Центр', cash: 3000, card: 0, transfer: 0, nonCash: 0, packageAmount: 0, packageVisits: 0,
    tips: 0, cashPayouts: 0, packageSales: 0, packageSalesCash: 0, expectedCash: 3000, linesCount: 2, shiftsCount: 1, openShifts: 0, ...overrides,
});

describe('«Касса за день» with package sales', () => {
    test('a branch shows its package sales and the cash part; a branch with only a sale is shown; sales without a branch are named', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint.startsWith('/api/dashboard/finance/cash-report')) {
                return {
                    ok: true,
                    data: {
                        date: '2026-12-06',
                        branches: [
                            branch({ packageSales: 9000, packageSalesCash: 6000, expectedCash: 9000 }),
                            branch({ branchId: 'br-2', branchName: 'Юг', linesCount: 0, cash: 0, expectedCash: 4500, packageSales: 4500, packageSalesCash: 4500 }),
                        ],
                        unassignedPackageSales: { total: 2000, cash: 1000, count: 1 },
                    },
                };
            }
            return { ok: true };
        });
        render(<QueryClientProvider client={createTestQueryClient()}><ManageCashReportScreen /></QueryClientProvider>);

        expect(await screen.findByText('Центр', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByTestId('cash-package-sales-br-1')).toBeTruthy();
        expect(screen.getByText('9 000 сом, наличными 6 000 сом')).toBeTruthy();
        expect(screen.getByText('Юг')).toBeTruthy();
        expect(screen.getByText('4 500 сом, наличными 4 500 сом')).toBeTruthy();
        expect(screen.getByText('Продажи пакетов без филиала: 2 000 сом, из них наличными 1 000 сом')).toBeTruthy();
    });

    test('gift certificates: what they paid, sold and refunded; a day with only a sale is shown', async () => {
        api.mockImplementation(async (endpoint: string) => endpoint.startsWith('/api/dashboard/finance/cash-report')
            ? { ok: true, data: { date: '2026-12-06', branches: [
                branch({ certificateAmount: 1500, certificateRefunds: 700 }),
                branch({ branchId: 'br-2', branchName: 'Юг', linesCount: 0, cash: 0, expectedCash: 2000, certificateSales: 2000 }),
            ] } }
            : { ok: true });
        render(<QueryClientProvider client={createTestQueryClient()}><ManageCashReportScreen /></QueryClientProvider>);

        expect(await screen.findByTestId('cash-certificate-line-br-1', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByTestId('cash-certificate-refunds-br-1')).toBeTruthy();
        expect(screen.queryByTestId('cash-certificate-sales-br-1')).toBeNull();
        expect(screen.getByTestId('cash-certificate-sales-br-2')).toBeTruthy();
    });

    test('an older answer without package fields shows no package line', async () => {
        api.mockImplementation(async (endpoint: string) => endpoint.startsWith('/api/dashboard/finance/cash-report')
            ? { ok: true, data: { date: '2026-12-06', branches: [{ ...branch({}), packageSales: undefined, packageSalesCash: undefined }] } }
            : { ok: true });
        render(<QueryClientProvider client={createTestQueryClient()}><ManageCashReportScreen /></QueryClientProvider>);

        expect(await screen.findByText('Центр', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByText('Продажи пакетов')).toBeNull();
        expect(screen.queryByTestId('cash-unassigned-package-sales')).toBeNull();
    });
});
