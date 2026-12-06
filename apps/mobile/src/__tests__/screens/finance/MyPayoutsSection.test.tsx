import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import MyPayoutsSection from '../../../screens/shifts/MyPayoutsSection';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

const renderSection = (period: 'day' | 'month' | 'year' = 'month') => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <MyPayoutsSection staffId="staff-1" period={period} date="2026-12-07" timeZone="Asia/Bishkek" />
    </QueryClientProvider>,
);

jest.setTimeout(20000);

beforeEach(() => api.mockReset());

describe('the master\'s payouts', () => {
    test('«Выплачено» and «К выплате» (outstanding) of the month, with the records, read as the staff card', async () => {
        api.mockResolvedValue({
            ok: true,
            data: {
                staffId: 'staff-1', dateFrom: '2026-12-01', dateTo: '2026-12-31',
                totals: { masterShare: 9000, tips: 500, accrued: 9500, paid: 4000, toPay: 5500, outstanding: 7200, closedShifts: 4, openShifts: 1 },
                payouts: [
                    { id: 'p-1', kind: 'advance', amount: 4500, method: 'cash', reason: null, paidAt: '2026-12-03T08:00:00Z', createdByName: 'Owner' },
                    { id: 'p-2', kind: 'correction', amount: -500, method: 'card', reason: 'Лишний аванс', paidAt: '2026-12-04T08:00:00Z', createdByName: 'Owner' },
                ],
            },
        });
        renderSection();

        expect(await screen.findByText('Ваши выплаты')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/staff/payouts?dateFrom=2026-12-01&dateTo=2026-12-31', { headers: { 'x-kezek-staff-id': 'staff-1' } });
        expect(await screen.findByText('4 000 сом')).toBeTruthy();
        expect(screen.getByText('7 200 сом')).toBeTruthy();
        expect(screen.getByText('Аванс')).toBeTruthy();
        expect(screen.getByText('-500 сом')).toBeTruthy();
        expect(screen.getByText('Лишний аванс')).toBeTruthy();
        expect(screen.getByText('Есть открытые смены: их заработок войдёт после закрытия.')).toBeTruthy();
        // A master does not see who recorded the payout.
        expect(screen.queryByText(/Записал/)).toBeNull();
    });

    test('a period without payouts says so; a failed read offers a retry', async () => {
        api.mockRejectedValueOnce(new Error('Network request failed'));
        api.mockResolvedValue({
            ok: true,
            data: { totals: { masterShare: 0, tips: 0, accrued: 0, paid: 0, toPay: 0, outstanding: 0, closedShifts: 0, openShifts: 0 }, payouts: [] },
        });
        renderSection('day');

        expect(await screen.findByText('Не удалось загрузить выплаты', {}, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByText('Повторить'));
        expect(await screen.findByText('За период выплат нет')).toBeTruthy();
        expect(api).toHaveBeenLastCalledWith('/api/staff/payouts?dateFrom=2026-12-07&dateTo=2026-12-07', expect.anything());
    });
});
