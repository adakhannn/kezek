import {
    calculateBaseShares,
    calculateDisplayShares,
    calculateShiftFinancials,
    calculateTotalDiscount,
    calculateTotalTips,
    isShiftPaymentMethod,
    sumMoney,
} from '../index';

// [turnover, discount, percentMaster, percentSalon, master share] — the last column was computed by
// PostgreSQL 17 with the expression save_staff_shift_command_internal_v1 stores (20261216090000):
// round((total + discount) * pm / (case when pm + ps = 0 then 100 else pm + ps end)).
const SQL_DISCOUNT_TABLE: ReadonlyArray<[number, number, number, number, number]> = [
    [0, 0, 33.33, 66.67, 0], [0, 0, 57, 43, 0], [0, 0, 60, 40, 0], [0, 0.5, 33.33, 66.67, 0], [0, 0.5, 57, 43, 0],
    [0, 0.5, 60, 40, 0], [0, 25, 33.33, 66.67, 8], [0, 25, 57, 43, 14], [0, 25, 60, 40, 15], [0, 999.99, 33.33, 66.67, 333],
    [0, 999.99, 57, 43, 570], [0, 999.99, 60, 40, 600], [50, 0, 33.33, 66.67, 17], [50, 0, 57, 43, 29], [50, 0, 60, 40, 30],
    [50, 0.5, 33.33, 66.67, 17], [50, 0.5, 57, 43, 29], [50, 0.5, 60, 40, 30], [50, 25, 33.33, 66.67, 25], [50, 25, 57, 43, 43],
    [50, 25, 60, 40, 45], [50, 999.99, 33.33, 66.67, 350], [50, 999.99, 57, 43, 598], [50, 999.99, 60, 40, 630],
    [149.99, 0, 33.33, 66.67, 50], [149.99, 0, 57, 43, 85], [149.99, 0, 60, 40, 90], [149.99, 0.5, 33.33, 66.67, 50],
    [149.99, 0.5, 57, 43, 86], [149.99, 0.5, 60, 40, 90], [149.99, 25, 33.33, 66.67, 58], [149.99, 25, 57, 43, 100],
    [149.99, 25, 60, 40, 105], [149.99, 999.99, 33.33, 66.67, 383], [149.99, 999.99, 57, 43, 655], [149.99, 999.99, 60, 40, 690],
    [1048.05, 0, 33.33, 66.67, 349], [1048.05, 0, 57, 43, 597], [1048.05, 0, 60, 40, 629], [1048.05, 0.5, 33.33, 66.67, 349],
    [1048.05, 0.5, 57, 43, 598], [1048.05, 0.5, 60, 40, 629], [1048.05, 25, 33.33, 66.67, 358], [1048.05, 25, 57, 43, 612],
    [1048.05, 25, 60, 40, 644], [1048.05, 999.99, 33.33, 66.67, 683], [1048.05, 999.99, 57, 43, 1167], [1048.05, 999.99, 60, 40, 1229],
];

describe('master share is taken from turnover + discount, as SQL stores it', () => {
    test.each(SQL_DISCOUNT_TABLE)('turnover %p, discount %p at %p/%p -> %p', (total, discount, pm, ps, expected) => {
        const shares = calculateBaseShares(total, 0, pm, ps, discount);
        expect(shares.masterShare).toBe(expected);
        // Master + salon = turnover + consumables, whatever the discount (the salon pays for it).
        expect(sumMoney([shares.masterShare, shares.salonShare])).toBe(total);
    });

    test('a free promotion visit still pays the master their percent of the catalog price', () => {
        const result = calculateShiftFinancials({
            totalAmount: 0, totalConsumables: 0, totalDiscount: 1000, percentMaster: 60, percentSalon: 40, hoursWorked: null, hourlyRate: null,
        });
        expect(result.finalMasterShare).toBe(600);
        expect(result.finalSalonShare).toBe(-600);
        expect(result.totalDiscount).toBe(1000);
    });
});

describe('tips and the hourly minimum', () => {
    test('tips are outside the turnover, the percentage and the master share', () => {
        const items = [{ serviceAmount: 1000, tipAmount: 150 }, { serviceAmount: 500, tipAmount: 0.1 }, { serviceAmount: 1, tipAmount: -5 }];
        expect(calculateTotalTips(items)).toBe(150.1);
        const result = calculateShiftFinancials({
            totalAmount: 1501, totalConsumables: 0, totalTips: calculateTotalTips(items), percentMaster: 50, percentSalon: 50, hoursWorked: null, hourlyRate: null,
        });
        expect(result.finalMasterShare).toBe(751);
        expect(result.totalTips).toBe(150.1);
    });

    test('the salon share goes negative when the top-up is larger than the salon part', () => {
        const result = calculateShiftFinancials({
            totalAmount: 1000, totalConsumables: 100, percentMaster: 50, percentSalon: 50, hoursWorked: 8, hourlyRate: 200,
        });
        expect(result.baseMasterShare).toBe(500);
        expect(result.topupAmount).toBe(1100);
        expect(result.finalMasterShare).toBe(1600);
        expect(result.finalSalonShare).toBe(-500);
        expect(sumMoney([result.finalMasterShare, result.finalSalonShare])).toBe(1100);
        expect(calculateDisplayShares(500, 600, 1600, true)).toEqual({ masterShare: 1600, salonShare: -500 });
    });

    test('discount totals ignore negative and non-finite values; payment methods are checked', () => {
        expect(calculateTotalDiscount([{ discountAmount: 500 }, { discountAmount: Number.NaN }, { discountAmount: -1 }, {}])).toBe(500);
        expect(['cash', 'card', 'transfer', 'package'].every(isShiftPaymentMethod)).toBe(true);
        expect(isShiftPaymentMethod('crypto')).toBe(false);
    });
});
