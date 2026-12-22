/**
 * The money of a shift is written by SQL (private.shift_money) and previewed by core-domain. Both are checked
 * against the same table of cases: here and in scripts/test-shift-hours-adjustment-isolated.mjs.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { DEFAULT_PERCENT_MASTER, DEFAULT_PERCENT_SALON } from '@core-domain/finance/defaults';
import { calculateShiftFinancials } from '@core-domain/finance/shift';

type Case = {
    name: string; total: number; consumables: number; discount: number;
    percentMaster: number | null; percentSalon: number | null; hours: number | null; hourlyRate: number | null;
    masterShare: number; salonShare: number; guaranteed: number; topup: number;
};

const cases = JSON.parse(
    readFileSync(join(process.cwd(), '..', '..', 'scripts', 'fixtures', 'shift-money-cases.json'), 'utf8'),
) as Case[];

describe('shift money: the preview gives the amounts SQL stores', () => {
    it.each(cases.map((item) => [item.name, item] as const))('%s', (_name, item) => {
        const result = calculateShiftFinancials({
            totalAmount: item.total,
            totalConsumables: item.consumables,
            totalDiscount: item.discount,
            percentMaster: item.percentMaster ?? DEFAULT_PERCENT_MASTER,
            percentSalon: item.percentSalon ?? DEFAULT_PERCENT_SALON,
            hoursWorked: item.hours,
            hourlyRate: item.hourlyRate,
        });
        expect({
            masterShare: result.finalMasterShare,
            salonShare: result.finalSalonShare,
            guaranteed: result.guaranteedAmount,
            topup: result.topupAmount,
        }).toEqual({
            masterShare: item.masterShare,
            salonShare: item.salonShare,
            guaranteed: item.guaranteed,
            topup: item.topup,
        });
    });
});
