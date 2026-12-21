import { computeShiftQuickMetrics } from '../../screens/shiftQuick/useShiftQuickScreenData';
import type { FinanceData, ShiftItem } from '../../screens/shiftQuick/types';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));

const item = (serviceAmount: number, consumablesAmount: number): ShiftItem =>
    ({ clientName: 'Client', serviceName: 'Haircut', serviceAmount, consumablesAmount, bookingId: null });
const data = (items: ShiftItem[], currentGuaranteedAmount: number | null, percent: [number, number] = [60, 40]): FinanceData => ({
    today: { exists: true, status: 'open', items, shift: null },
    staffPercentMaster: percent[0], staffPercentSalon: percent[1], hourlyRate: null, currentHoursWorked: null,
    currentGuaranteedAmount, isDayOff: false,
});

describe('my shift: the live split comes from the shared finance domain (@core-domain/finance)', () => {
    test('the share by percent when there is no hourly minimum', () => {
        expect(computeShiftQuickMetrics(data([item(700, 100), item(300, 0)], null))).toEqual({
            sharesKnown: true, totalAmount: 1000, totalConsumables: 100, baseMasterShare: 600, currentGuaranteed: 0,
            finalMasterShare: 600, finalSalonShare: 500, topupAmount: 0, totalTips: 0, totalDiscount: 0,
        });
    });

    test('the hourly minimum tops the master up and comes out of the salon share', () => {
        expect(computeShiftQuickMetrics(data([item(1000, 100)], 800))).toMatchObject({
            baseMasterShare: 600, finalMasterShare: 800, topupAmount: 200, finalSalonShare: 300,
        });
    });

    test('a minimum below the share changes nothing; percentages are normalised', () => {
        expect(computeShiftQuickMetrics(data([item(1000, 0)], 300, [30, 20]))).toMatchObject({
            baseMasterShare: 600, finalMasterShare: 600, topupAmount: 0, finalSalonShare: 400,
        });
    });

    test('no data is an empty shift with unknown shares', () => {
        expect(computeShiftQuickMetrics(undefined)).toMatchObject({ sharesKnown: false, totalAmount: 0, finalMasterShare: 0, finalSalonShare: 0 });
    });

    test('without the percent from the shift or the staff card the shares are unknown, never an invented 60/40 (audit M17)', () => {
        const unknown = { ...data([item(1000, 0)], 800), staffPercentMaster: null, staffPercentSalon: null } as unknown as FinanceData;
        expect(computeShiftQuickMetrics(unknown)).toMatchObject({
            sharesKnown: false, totalAmount: 1000, finalMasterShare: 0, finalSalonShare: 0, topupAmount: 0, baseMasterShare: 0,
        });
    });

    test('wave 2a: the percent is taken from turnover + promotion discount, with the terms frozen at open; tips stay apart', () => {
        const lines: ShiftItem[] = [
            { ...item(0, 0), discountAmount: 1000, tipAmount: 200 },
            { ...item(1000, 0), paymentMethod: 'card' },
        ];
        const frozen = data(lines, null, [60, 40]);
        frozen.today.shift = {
            id: 's', ledger_revision: 1, shift_date: '2026-12-06', status: 'open', opened_at: null, total_amount: 0, consumables_amount: 0,
            master_share: 0, salon_share: 0, hours_worked: null, hourly_rate: null, guaranteed_amount: 0, percent_master: 50, percent_salon: 50,
        };
        // (1000 + 1000) x 50% = 1000 to the master; the salon gets 1000 - 1000 = 0; the 200 tip is the master's on top.
        expect(computeShiftQuickMetrics(frozen)).toMatchObject({ totalAmount: 1000, totalDiscount: 1000, totalTips: 200, finalMasterShare: 1000, finalSalonShare: 0 });
    });

    test('the salon share goes below zero when the minimum top-up is larger than it', () => {
        expect(computeShiftQuickMetrics(data([item(500, 0)], 900))).toMatchObject({ baseMasterShare: 300, topupAmount: 600, finalMasterShare: 900, finalSalonShare: -400 });
    });
});
