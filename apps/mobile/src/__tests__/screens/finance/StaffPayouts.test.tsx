import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import FinancePayoutsSection from '../../../screens/manage/finance/FinancePayoutsSection';
import StaffPayoutsSection from '../../../screens/manageStaff/StaffPayoutsSection';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
let mockUuid = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `00000000-0000-4000-8000-00000000000${++mockUuid}` }));
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

const totals = { masterShare: 9000, tips: 1000, accrued: 10000, paid: 3000, toPay: 7000, outstanding: 8500, closedShifts: 3, openShifts: 0 };
const report = (payouts: unknown[] = []) => ({ ok: true, data: { staffId: 'st-1', dateFrom: '2026-12-01', dateTo: '2026-12-31', totals, payouts } });

const wrap = (node: React.ReactElement) => render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);

jest.setTimeout(20000);

beforeEach(() => {
    api.mockReset();
    mockShowToast.mockReset();
    mockUuid = 0;
});

describe('payouts for owners and managers', () => {
    test('a master\'s block shows accrued, paid and «К выплате»; the records name who recorded them', async () => {
        api.mockResolvedValue(report([
            { id: 'p-1', kind: 'payout', amount: 3000, method: 'transfer', reason: 'За неделю', paidAt: '2026-12-05T08:00:00Z', createdByName: 'Айгуль' },
        ]));
        wrap(<StaffPayoutsSection bizId="biz-1" staffId="st-1" period="month" date="2026-12-07" timeZone="Asia/Bishkek" />);

        expect(await screen.findByText('10 000 сом')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/dashboard/staff/st-1/payouts?dateFrom=2026-12-01&dateTo=2026-12-31');
        expect(screen.getByText('8 500 сом')).toBeTruthy();
        expect(screen.getByText('Записал(а): Айгуль')).toBeTruthy();
        expect(screen.getByText('За неделю')).toBeTruthy();
    });

    test('«Записать выплату»: a correction needs a reason; the same submission keeps its Idempotency-Key', async () => {
        let posts = 0;
        api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
            if (options?.method === 'POST') {
                posts += 1;
                // The first answer is lost: the retry must reuse the key.
                if (posts === 1) throw new Error('Network request failed');
                return { ok: true, data: { id: 'p-9' } };
            }
            return report();
        });
        wrap(<StaffPayoutsSection bizId="biz-1" staffId="st-1" period="day" date="2026-12-07" timeZone="Asia/Bishkek" />);

        fireEvent.press(await screen.findByTestId('staff-payouts-record'));
        fireEvent.press(screen.getByText('Корректировка'));
        fireEvent.changeText(screen.getByTestId('payout-amount'), '-500');
        fireEvent.press(screen.getByTestId('payout-save'));
        expect(await screen.findByText('Укажите причину корректировки — не короче 3 символов.')).toBeTruthy();
        expect(posts).toBe(0);

        fireEvent.changeText(screen.getByTestId('payout-reason'), 'Лишний аванс');
        fireEvent.press(screen.getByText('Карта'));
        fireEvent.press(screen.getByTestId('payout-save'));
        expect(await screen.findByText(/соединени|сети|интернет/i)).toBeTruthy();
        fireEvent.press(screen.getByTestId('payout-save'));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Выплата записана', 'success'));

        const postCalls = api.mock.calls.filter(([, options]) => options?.method === 'POST');
        expect(postCalls).toHaveLength(2);
        const [endpoint, first] = postCalls[0];
        expect(endpoint).toBe('/api/dashboard/staff/st-1/payouts');
        expect(JSON.parse(String(first?.body))).toEqual({ kind: 'correction', amount: -500, method: 'card', reason: 'Лишний аванс' });
        const key = (first?.headers as Record<string, string>)['Idempotency-Key'];
        expect(key).toMatch(/^[0-9a-f-]{36}$/);
        expect((postCalls[1][1]?.headers as Record<string, string>)['Idempotency-Key']).toBe(key);
        // The form closes and the block reloads.
        await waitFor(() => expect(screen.queryByTestId('payout-form')).toBeNull());
    });

    test('Finance lists every master with «К выплате» and opens the master', async () => {
        api.mockResolvedValue({
            ok: true,
            data: {
                staff: [
                    { staffId: 'st-1', staffName: 'Бакыт', isActive: true, accrued: 12000, paid: 5000, toPay: 7000, outstanding: 9100, openShifts: 1 },
                    { staffId: 'st-2', staffName: 'Нурлан', isActive: false, accrued: 0, paid: 0, toPay: 0, outstanding: 400, openShifts: 0 },
                ],
            },
        });
        const onOpen = jest.fn();
        wrap(<FinancePayoutsSection bizId="biz-1" period="month" anchor="2026-12-07" branchId="br-1" onOpenStaff={onOpen} />);

        expect(await screen.findByText('Бакыт')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/dashboard/finance/payouts?dateFrom=2026-12-01&dateTo=2026-12-31&branchId=br-1');
        expect(screen.getByText('9 100 сом')).toBeTruthy();
        expect(screen.getByText('Не работает')).toBeTruthy();
        fireEvent.press(screen.getByTestId('finance-payouts-st-1'));
        expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ staffId: 'st-1' }));
    });

    test('Finance without payouts says so', async () => {
        api.mockResolvedValue({ ok: true, data: { staff: [] } });
        wrap(<FinancePayoutsSection bizId="biz-1" period="day" anchor="2026-12-07" branchId="all" onOpenStaff={jest.fn()} />);
        expect(await screen.findByText('За период нет начислений и выплат')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/dashboard/finance/payouts?dateFrom=2026-12-07&dateTo=2026-12-07');
    });
});
