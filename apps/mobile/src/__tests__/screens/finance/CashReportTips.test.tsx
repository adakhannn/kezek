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
    branchId: 'br-1', branchName: 'Центр', cash: 3000, card: 1200, transfer: 0, nonCash: 1200, packageAmount: 0, packageVisits: 0,
    tips: 0, cashPayouts: 0, packageSales: 0, packageSalesCash: 0, expectedCash: 3000, linesCount: 3, shiftsCount: 1, openShifts: 0, ...overrides,
});

const answer = (branches: unknown[], unassignedPackageSales = { total: 0, cash: 0, count: 0 }) => {
    api.mockImplementation(async (endpoint: string) => endpoint.startsWith('/api/dashboard/finance/cash-report')
        ? { ok: true, data: { date: '2026-12-07', branches, unassignedPackageSales } }
        : { ok: true });
};

const renderScreen = () => render(<QueryClientProvider client={createTestQueryClient()}><ManageCashReportScreen /></QueryClientProvider>);

describe('«Касса за день»: tips follow the payment method of their line (docs/FINANCE_RULES.md, 2026-12-20)', () => {
    test('cash tips: the master took them; card and transfer tips: inside non-cash; corrections: a line of their own', async () => {
        // 200 of tips: 150 in cash (one of them on a package line), 50 by card — already inside nonCash 1 200.
        answer([branch({ tips: 200, tipsCash: 150, tipsNonCash: 50, cashPayouts: 500, cashCorrections: -100, expectedCash: 2500 })]);
        renderScreen();

        expect(await screen.findByText('Центр', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Чаевые наличными: 150 сом — мастер забрал сам')).toBeTruthy();
        expect(screen.getByTestId('cash-tips-non-cash-br-1')).toBeTruthy();
        expect(screen.getByText('в т. ч. чаевые картой и переводом (начисляются мастеру)')).toBeTruthy();
        expect(screen.getByText('50 сом')).toBeTruthy();
        expect(screen.getByText('Корректировки выплат наличными: -100 сом — в «Ожидается в кассе» не входят')).toBeTruthy();
        // The old claim «в кассу не входят» for all tips is gone.
        expect(screen.queryByText(/Чаевые мастерам/)).toBeNull();
        expect(screen.getByText('2 500 сом')).toBeTruthy();
    });

    test('only card tips: no cash tip line, the card tips under non-cash', async () => {
        answer([branch({ tips: 200, tipsCash: 0, tipsNonCash: 200, nonCash: 1400 })]);
        renderScreen();

        expect(await screen.findByTestId('cash-tips-non-cash-br-1', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('cash-tips-cash-br-1')).toBeNull();
        expect(screen.queryByText(/мастер забрал сам/)).toBeNull();
    });

    test('an older answer with the total only names the tips without a claim about the register', async () => {
        answer([branch({ tips: 200 })]);
        renderScreen();

        expect(await screen.findByText('Чаевые мастерам: 200 сом', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByText(/в кассу не входят/)).toBeNull();
        expect(screen.queryByTestId('cash-tips-non-cash-br-1')).toBeNull();
        expect(screen.queryByTestId('cash-corrections-br-1')).toBeNull();
    });

    test('a day with only a correction is shown; the «Без филиала» entry replaces the old unassigned line', async () => {
        answer([
            branch({ linesCount: 0, cash: 0, nonCash: 0, card: 0, expectedCash: 0, cashCorrections: 300 }),
            { ...branch({ linesCount: 0, cash: 0, nonCash: 0, card: 0, expectedCash: 1000, packageSales: 1000, packageSalesCash: 1000 }), branchId: null, branchName: null, noBranch: true },
        ], { total: 1000, cash: 1000, count: 1 });
        renderScreen();

        expect(await screen.findByTestId('cash-corrections-br-1', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Без филиала')).toBeTruthy();
        expect(screen.getByTestId('cash-branch-none')).toBeTruthy();
        expect(screen.queryByTestId('cash-unassigned-package-sales')).toBeNull();
    });
});
