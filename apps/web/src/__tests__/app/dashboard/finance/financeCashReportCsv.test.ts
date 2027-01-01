import { shiftLinesCsvRows } from '@/app/dashboard/finance/components/FinanceCashReportSection';
import { financePeriodRange } from '@/app/dashboard/finance/components/financePeriodDate';
import type { ShiftLineExportRow } from '@/lib/finance/cashReportService';
import { formatMoneyPlain } from '@/lib/finance/financeFormat';

const russian = (_key: string, fallback?: string) => fallback ?? '';

test('CSV money uses the shared tyiyn rounding, not toFixed', () => {
    expect(formatMoneyPlain(1200)).toBe('1200');
    expect(formatMoneyPlain(1200.5)).toBe('1200.50');
    expect(formatMoneyPlain(0.125)).toBe('0.13');
    expect(formatMoneyPlain(2.675)).toBe(String(Math.round(2.675 * 100) / 100)); // same as core-domain toMoneyCents
    expect(formatMoneyPlain(-200)).toBe('-200');
    expect(formatMoneyPlain(null)).toBe('0');
});

test('shift line rows: one row per line, plain money, localized method and status', () => {
    const line: ShiftLineExportRow = {
        shiftDate: '2026-12-05', branchName: 'Центр', staffName: 'Айгуль', shiftStatus: 'open', autoClosed: false,
        clientName: '=HYPERLINK("x")', serviceName: 'Стрижка', serviceAmount: 500, discountAmount: 100,
        consumablesAmount: 49.5, tipAmount: 0, paymentMethod: 'package', percentMaster: 60, bookingId: null, certificateAmount: 300, createdAt: '2026-12-05T06:00:00Z',
    };
    const [header, row] = shiftLinesCsvRows([line, { ...line, shiftStatus: 'closed', autoClosed: true, paymentMethod: 'card' }], russian);
    expect(header).toHaveLength(14);
    expect(row).toEqual(['2026-12-05', 'Центр', 'Айгуль', 'Открыта (предварительно)', '=HYPERLINK("x")', 'Стрижка',
        '500', '100', '49.50', '0', 'Пакет', '60', 'нет', '300']);
    const second = shiftLinesCsvRows([{ ...line, shiftStatus: 'closed', autoClosed: true, paymentMethod: 'card' }], russian)[1];
    expect(second[3]).toBe('Закрыта');
    expect(second[10]).toBe('Карта');
    expect(second[12]).toBe('да');
});

test('the export period follows the page period', () => {
    expect(financePeriodRange('day', '2026-12-05')).toEqual({ dateFrom: '2026-12-05', dateTo: '2026-12-05' });
    expect(financePeriodRange('month', '2026-02-01')).toEqual({ dateFrom: '2026-02-01', dateTo: '2026-02-28' });
    expect(financePeriodRange('month', '2028-02-10')).toEqual({ dateFrom: '2028-02-01', dateTo: '2028-02-29' });
    expect(financePeriodRange('year', '2026-07-01')).toEqual({ dateFrom: '2026-01-01', dateTo: '2026-12-31' });
});
