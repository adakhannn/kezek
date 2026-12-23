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

describe('stats failing to load (prod 403 «Нет доступа к кабинету сотрудника», Dec 2026)', () => {
    const forbidden = () => Object.assign(new Error('Нет доступа к кабинету сотрудника'), { status: 403 });
    const payoutsReport = () => ({ ok: true, data: {
        staffId: 'staff-1', dateFrom: '2026-12-07', dateTo: '2026-12-07',
        totals: { masterShare: 600, tips: 0, accrued: 600, paid: 200, toPay: 400, outstanding: 400, closedShifts: 1, openShifts: 0 },
        payouts: [{ id: 'p-1', kind: 'payout', amount: 200, method: 'cash', reason: null, paidAt: '2026-12-07T08:00:00Z', createdByName: 'Адахан' }],
    } });

    test('the period picker stays, the error says what to do next and the payouts load on their own', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint.includes('/finance/stats')) throw forbidden();
            if (endpoint.includes('/finance/audit-log')) return { ok: true, data: { entries: [] } };
            if (endpoint.includes('/payouts')) return payoutsReport();
            return { ok: true };
        });
        renderWithClient(<ManageStaffFinanceStatsScreen />);

        expect(await screen.findByText(/^Нет доступа к кабинету сотрудника\. Обновите экран\./, {}, { timeout: 5000 })).toBeTruthy();
        // The arrows and the date stay, so another period can be tried.
        expect(screen.getByTestId('finance-anchor-prev')).toBeTruthy();
        expect(screen.getByTestId('finance-anchor-next')).toBeTruthy();
        // «Начислено / Выплачено / К выплате» and the records do not depend on the stats request.
        expect(await screen.findByTestId('staff-payouts-accrued')).toBeTruthy();
        expect(screen.getByText('Записал(а): Адахан')).toBeTruthy();
        const payoutCalls = api.mock.calls.map(([endpoint]) => endpoint).filter((endpoint) => endpoint.includes('/payouts'));
        expect(payoutCalls[0]).toMatch(/^\/api\/dashboard\/staff\/staff-1\/payouts\?dateFrom=\d{4}-\d{2}-\d{2}&dateTo=\d{4}-\d{2}-\d{2}$/);

        // A step back loads both for the previous day.
        fireEvent.press(screen.getByTestId('finance-anchor-prev'));
        await waitFor(() => expect(statsCalls().some((endpoint) => /period=day&date=\d{4}-\d{2}-\d{2}/.test(endpoint))).toBe(true));
    });

    test('the payouts block shows its own error with a retry, apart from the stats', async () => {
        let payoutsFail = true;
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint.includes('/finance/stats')) return { ok: true, data: { stats: stats() } };
            if (endpoint.includes('/finance/audit-log')) return { ok: true, data: { entries: [] } };
            if (endpoint.includes('/payouts')) {
                if (payoutsFail) throw Object.assign(new Error('Internal'), { status: 500 });
                return payoutsReport();
            }
            return { ok: true };
        });
        renderWithClient(<ManageStaffFinanceStatsScreen />);

        expect(await screen.findByText('Не удалось загрузить выплаты', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Выручка салона')).toBeTruthy();
        payoutsFail = false;
        fireEvent.press(screen.getAllByText('Повторить').at(-1)!);
        expect(await screen.findByTestId('staff-payouts-accrued')).toBeTruthy();
    });
});

describe('owner period stats: percents of turnover (docs/FINANCE_RULES.md)', () => {
    test('turnover is services only; «Мастеру» and «Салону» are percents of it, consumables shown on top', async () => {
        renderWithClient(<ManageStaffFinanceStatsScreen />);
        // 10 000 services + 2 000 consumables; 6 000 to the master, 6 000 to the salon.
        expect(await screen.findByText('Выручка салона')).toBeTruthy();
        expect(screen.getAllByText(/^10\s000 сом$/).length).toBeGreaterThan(0);
        expect(screen.getByText('Мастеру')).toBeTruthy();
        expect(screen.getByText('Бизнесу')).toBeTruthy();
        // «Мастеру» keeps its caption; «Салону» leaves the consumables out of its percent: (6 000 − 2 000) / 10 000.
        expect(screen.getByText('60% · от выручки')).toBeTruthy();
        expect(screen.getByText('4 000 сом (40%) + расходники 2 000 сом')).toBeTruthy();
    });
});

describe('a shift card of the owner\'s stats (wave 2a)', () => {
    test('shows the salon top-up from its cash, the tips, a negative salon share as is, line notes and the auto-close mark', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint.includes('/finance/stats')) {
                return { ok: true, data: { stats: stats({ shiftsCount: 1, closedShiftsCount: 1, shifts: [{
                    ledger_revision: 3, timezone: 'Asia/Bishkek', day_hours: 24, id: 'sh-1', shift_date: '2026-11-10', status: 'closed',
                    opened_at: '2026-11-10T03:00:00Z', closed_at: '2026-11-10T13:00:00Z', total_amount: 500, consumables_amount: 0,
                    master_share: 900, salon_share: -400, base_master_share: 300, late_minutes: 0, hours_worked: 9, hourly_rate: 100,
                    guaranteed_amount: 900, topup_amount: 600, tips_amount: 250, discount_amount: 0, auto_closed: true,
                    items: [{ id: 'it-1', client_name: 'Айгуль', service_name: 'Стрижка', service_amount: 500, consumables_amount: 0, note: null,
                        booking_id: null, created_at: null, payment_method: 'transfer', tip_amount: 250, discount_amount: 0 }],
                }] }) } };
            }
            if (endpoint.includes('/finance/audit-log')) return { ok: true, data: { entries: [] } };
            return { ok: true };
        });
        renderWithClient(<ManageStaffFinanceStatsScreen />);

        expect(await screen.findByText('Закрыта автоматически — проверьте часы', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText(/Доплата мастерам до гарантированного минимума: 600/)).toBeTruthy();
        expect(screen.getAllByText(/Чаевые: 250/).length).toBeGreaterThan(0);
        expect(screen.getByText(/Бизнесу: −400/)).toBeTruthy();
        // The card opens on a tap to its lines.
        fireEvent.press(screen.getByText('Закрыта автоматически — проверьте часы'));
        expect(await screen.findByText('Перевод')).toBeTruthy();
    });
});

describe('owner period stats of one master (wave 2a)', () => {
    test('closed-shift totals with tips and the salon top-up; the open shift apart as preliminary', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint.includes('/finance/stats')) {
                return { ok: true, data: { stats: stats({ totalTips: 450, totalTopupAmount: 200,
                    preliminary: { shifts: 1, totalAmount: 800, totalMaster: 480, totalSalon: 320, totalConsumables: 0, totalTips: 0, totalTopup: 0 } }) } };
            }
            if (endpoint.includes('/finance/audit-log')) return { ok: true, data: { entries: [] } };
            return { ok: true };
        });
        renderWithClient(<ManageStaffFinanceStatsScreen />);

        expect(await screen.findByText('Открытые смены (предварительно)', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText(/^800\s/)).toBeTruthy();
        expect(screen.getByText('Чаевые')).toBeTruthy();
        expect(screen.getByText(/^450\s/)).toBeTruthy();
        expect(screen.getByText('Доплата мастерам до гарантированного минимума')).toBeTruthy();
    });
});
