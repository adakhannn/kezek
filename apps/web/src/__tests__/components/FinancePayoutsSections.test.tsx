/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { FinancePayoutsSection } from '@/app/dashboard/finance/components/FinancePayoutsSection';
import { StaffPayoutsSection } from '@/app/dashboard/staff/[id]/finance/components/StaffPayoutsSection';
import { MyPayoutsSummary } from '@/app/staff/finance/components/MyPayoutsSummary';
import { statsPayoutRange } from '@/app/staff/finance/components/StatsView';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ locale: 'ru', t: (_key: string, fallback: string) => fallback }),
}));
jest.mock('@/components/BusinessTimeZoneContext', () => ({ useBusinessTimeZone: () => 'Asia/Bishkek' }));

const t = (key: string, fallback?: string) => fallback || key;
const totals = { masterShare: 5000, tips: 300, accrued: 5300, paid: 1000, toPay: 4300, outstanding: 6300, closedShifts: 4, openShifts: 1,
    byKind: { payout: 1000, advance: 0, correction: 0 } };
const payout = { id: 'p-1', staffId: 's-1', branchId: 'b-1', kind: 'correction', amount: -100, method: 'cash', reason: 'Записано дважды',
    paidAt: '2026-12-10T10:00:00Z', createdBy: 'o', createdByName: 'Айгуль', createdAt: '2026-12-10T10:00:00Z' };

function answer(data: unknown) {
    return { ok: true, json: async () => ({ ok: true, data }) };
}

beforeEach(() => {
    jest.restoreAllMocks();
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { randomUUID: () => '55555555-5555-4555-8555-555555555555' } });
});

test('the business section lists accrued, paid and to pay (the balance) per master for the period', async () => {
    global.fetch = jest.fn().mockResolvedValue(answer({ dateFrom: '2026-12-01', dateTo: '2026-12-31', branchId: null,
        staff: [{ staffId: 's-1', staffName: 'Айжан', isActive: true, masterShare: 5000, tips: 300, accrued: 5300, paid: 1000, toPay: 4300, outstanding: 6300, openShifts: 0 }] })) as never;
    render(<FinancePayoutsSection period="month" date="2026-12-05" branchId="all" locale="ru" t={t} />);
    expect(await screen.findByText('Айжан')).toBeTruthy();
    expect(screen.getByText(/5\s300 сом/)).toBeTruthy();
    expect(screen.getByText(/6\s300 сом/)).toBeTruthy();
    expect((global.fetch as jest.Mock).mock.calls[0][0]).toBe('/api/dashboard/finance/payouts?dateFrom=2026-12-01&dateTo=2026-12-31');
});

test('the master section shows the totals and the records, and records a correction with a reason and a key', async () => {
    const fetchMock = jest.fn()
        .mockResolvedValueOnce(answer({ staffId: 's-1', dateFrom: '2026-12-05', dateTo: '2026-12-05', totals, payouts: [payout] }))
        .mockResolvedValueOnce(answer({ ...payout, replayed: false }))
        .mockResolvedValueOnce(answer({ staffId: 's-1', dateFrom: '2026-12-05', dateTo: '2026-12-05', totals, payouts: [payout] }));
    global.fetch = fetchMock as never;
    render(<StaffPayoutsSection staffId="s-1" period="day" date="2026-12-05" locale="ru" t={(key, fallback) => fallback || key} />);
    expect(await screen.findByText('Записано дважды')).toBeTruthy();
    expect(screen.getByText('Записал(а): Айгуль')).toBeTruthy();
    expect(screen.getByText(/Есть открытые смены|finance\.payouts\.openShifts/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Записать выплату' }));
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'correction' } });
    const inputs = screen.getAllByRole('textbox');
    fireEvent.change(inputs[0], { target: { value: '-100' } });
    fireEvent.change(inputs[1], { target: { value: 'Записано дважды' } });
    fireEvent.click(screen.getByRole('button', { name: 'Записать' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('/api/dashboard/staff/s-1/payouts');
    expect(JSON.parse(init.body)).toEqual({ kind: 'correction', amount: -100, method: 'cash', reason: 'Записано дважды' });
    expect(init.headers['Idempotency-Key']).toBe('55555555-5555-4555-8555-555555555555');
    expect(await screen.findByText('Выплата записана')).toBeTruthy();
});

test('a negative payout is refused in the form without a request', async () => {
    const fetchMock = jest.fn().mockResolvedValue(answer({ staffId: 's-1', dateFrom: '2026-12-05', dateTo: '2026-12-05', totals, payouts: [] }));
    global.fetch = fetchMock as never;
    render(<StaffPayoutsSection staffId="s-1" period="day" date="2026-12-05" locale="ru" t={(key, fallback) => fallback || key} />);
    await screen.findByText('За период выплат нет');
    fireEvent.click(screen.getByRole('button', { name: 'Записать выплату' }));
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: '-5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Записать' }));
    expect(await screen.findByText('Введите сумму: больше нуля, у корректировки — не ноль.')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('the master sees «Выплачено» and «К выплате»; for all time only «К выплате»', async () => {
    global.fetch = jest.fn().mockResolvedValue(answer({ staffId: 's-1', dateFrom: '2026-12-01', dateTo: '2026-12-31', totals, payouts: [] })) as never;
    const { unmount } = render(<MyPayoutsSummary dateFrom="2026-12-01" dateTo="2026-12-31" />);
    expect(await screen.findByText('Выплачено')).toBeTruthy();
    expect(screen.getByText(/6\s300 сом/)).toBeTruthy();
    unmount();
    render(<MyPayoutsSummary dateFrom="2026-12-06" dateTo="2026-12-06" allTime />);
    expect(await screen.findByText('К выплате')).toBeTruthy();
    expect(screen.queryByText('Выплачено')).toBeNull();
});

test('the stats period becomes business-local dates', () => {
    const tz = 'Asia/Bishkek';
    expect(statsPayoutRange('day', new Date('2026-12-05T20:00:00Z'), new Date(), 2026, tz)).toEqual({ dateFrom: '2026-12-06', dateTo: '2026-12-06' });
    expect(statsPayoutRange('month', new Date(), new Date('2026-02-10T00:00:00Z'), 2026, tz)).toEqual({ dateFrom: '2026-02-01', dateTo: '2026-02-28' });
    expect(statsPayoutRange('year', new Date(), new Date(), 2025, tz)).toEqual({ dateFrom: '2025-01-01', dateTo: '2025-12-31' });
    expect(statsPayoutRange('all', new Date(), new Date(), 2026, tz, new Date('2026-12-06T03:00:00Z'))).toEqual({ dateFrom: '2026-12-06', dateTo: '2026-12-06' });
});
