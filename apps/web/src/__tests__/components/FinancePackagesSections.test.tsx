/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { SellVisitPackageModal } from '@/app/dashboard/bookings/components/SellVisitPackageModal';
import { FinanceCashReportSection } from '@/app/dashboard/finance/components/FinanceCashReportSection';
import { FinancePackagesSection } from '@/app/dashboard/finance/components/FinancePackagesSection';

// A stable t, as the provider gives: the modal reloads its plans when t changes.
jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const language = { locale: 'ru', t: (_key: string, fallback?: string) => fallback ?? _key };
    return { useLanguage: () => language };
});
jest.mock('@/hooks/useToast', () => ({ useToast: () => ({ showError: jest.fn(), showSuccess: jest.fn() }) }));

const t = (key: string, fallback?: string) => fallback || key;
const answer = (data: unknown) => ({ ok: true, json: async () => ({ ok: true, data }) });
const use = { id: 'use-1', packageId: 'pkg-1', bookingId: 'b-1', usedAt: '2026-12-05T08:00:00Z', clientName: 'Айжан', planName: '3 визита',
    visitAmount: 333.33, prepaid: true, revertedAt: null, revertReason: null, revertedByName: null };
const report = {
    dateFrom: '2026-12-01', dateTo: '2026-12-31', branchId: null,
    sales: { count: 1, total: 1000, cash: 1000, card: 0, transfer: 0 },
    advanceRemaining: 666.67, advancePackages: 1, expiredUnused: 0,
    salesList: [{ id: 'pkg-1', soldAt: '2026-12-05T04:00:00Z', clientName: 'Айжан', planName: '3 визита', salePrice: 1000,
        paymentMethod: 'cash', branchId: 'b', visitsTotal: 3, remainingVisits: 2, validUntil: '2027-01-05', soldByName: 'Owner' }],
    uses: [use],
};

beforeEach(() => { jest.restoreAllMocks(); });

test('the packages section shows sales, the advance, and undoes a wrong visit with a reason', async () => {
    const fetchMock = jest.fn()
        .mockResolvedValueOnce(answer(report))
        .mockResolvedValueOnce(answer({ useId: 'use-1', packageId: 'pkg-1', remainingVisits: 3, alreadyReverted: false }))
        .mockResolvedValueOnce(answer({ ...report, uses: [{ ...use, revertedAt: '2026-12-06T08:00:00Z', revertReason: 'Ошибка', revertedByName: 'Owner' }] }));
    global.fetch = fetchMock as never;
    render(<FinancePackagesSection period="month" date="2026-12-05" branchId="all" locale="ru" t={t} />);
    expect(await screen.findByText('Продажи пакетов')).toBeTruthy();
    expect(screen.getByText(/666,67 сом|666\.67/)).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/dashboard/finance/packages?dateFrom=2026-12-01&dateTo=2026-12-31');

    // The row button opens a dialog; the reason is required before the visit is returned.
    fireEvent.click(screen.getByRole('button', { name: /^Отменить списание: Айжан/ }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    const confirm = screen.getByRole('button', { name: 'Вернуть визит' });
    expect(confirm).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByLabelText('Причина'), { target: { value: '  Ошибка ' } });
    expect(confirm).toHaveProperty('disabled', false);
    fireEvent.click(confirm);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('/api/dashboard/visit-packages/uses/use-1/revert');
    expect(JSON.parse(init.body)).toEqual({ reason: 'Ошибка' });
    expect(await screen.findByText('Визит возвращён в пакет')).toBeTruthy();
    expect(screen.getByText(/Отменено: Ошибка/)).toBeTruthy();
});

test('a blank or too short reason cannot be sent, and «Не возвращать» closes the dialog', async () => {
    const fetchMock = jest.fn().mockResolvedValue(answer(report));
    global.fetch = fetchMock as never;
    render(<FinancePackagesSection period="month" date="2026-12-05" branchId="all" locale="ru" t={t} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Отменить списание/ }));
    fireEvent.change(screen.getByLabelText('Причина'), { target: { value: ' ab ' } });
    expect(screen.getByRole('button', { name: 'Вернуть визит' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: 'Не возвращать' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('the cash report counts a day with only package sales and shows sales without a branch', async () => {
    const branch = { branchId: 'b', branchName: 'Центр', cash: 0, card: 0, transfer: 0, nonCash: 0, packageAmount: 0, packageVisits: 0, tips: 0,
        cashPayouts: 0, packageSales: 1000, packageSalesCash: 1000, expectedCash: 1000, linesCount: 0, shiftsCount: 0, openShifts: 0 };
    global.fetch = jest.fn().mockResolvedValue(answer({ date: '2026-12-05', branches: [branch], unassignedPackageSales: { total: 900, cash: 0, count: 1 } })) as never;
    render(<FinanceCashReportSection period="day" date="2026-12-05" branchId="all" locale="ru" t={t} />);
    expect(await screen.findByText('Центр')).toBeTruthy();
    expect(screen.getAllByText('Продажи пакетов').length).toBe(1);
    expect(screen.getByText(/Продажи пакетов без филиала/)).toBeTruthy();
});

test('selling a priced package asks how it was paid and sends the method', async () => {
    const plan = { id: 'plan-1', name_ru: '3 визита', visit_count: 3, validity_days: 30, discount_type: 'percent', discount_value: 0, price: 1000, is_active: true };
    const fetchMock = jest.fn()
        .mockResolvedValueOnce(answer({ plans: [plan] }))
        .mockResolvedValueOnce(answer({ package: { id: 'pkg-1' } }));
    global.fetch = fetchMock as never;
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { randomUUID: () => '66666666-6666-4666-8666-666666666666' } });
    render(<SellVisitPackageModal isOpen onClose={jest.fn()} clientId="client-1" clientName="Айжан" />);
    expect(await screen.findByRole('option', { name: '3 визита — Визиты: 3, Срок (дней): 30, Цена: 1000' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Как оплатили'), { target: { value: 'card' } });
    fireEvent.click(screen.getByRole('button', { name: 'Продать пакет' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ plan_id: 'plan-1', payment_method: 'card' });
});
