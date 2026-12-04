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
            totalAmount: 1000, totalConsumables: 100, baseMasterShare: 600, currentGuaranteed: 0,
            finalMasterShare: 600, finalSalonShare: 500, topupAmount: 0,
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

    test('no data is an empty shift', () => {
        expect(computeShiftQuickMetrics(undefined)).toMatchObject({ totalAmount: 0, finalMasterShare: 0, finalSalonShare: 0 });
    });
});
