/**
 * Расчёт базовых долей мастера и салона.
 */

import { calculateMasterShareExact, fromMoneyCents, toMoneyCents } from './money';

export function calculateBaseMasterShare(
    totalAmount: number,
    percentMaster: number,
    percentSalon: number,
): number {
    // Same rounding as the SQL shift commands (round(total * pm / (pm + ps))).
    return calculateMasterShareExact(totalAmount, percentMaster, percentSalon);
}

export function calculateBaseSalonShare(
    totalAmount: number,
    totalConsumables: number,
    percentMaster: number,
    percentSalon: number,
): number {
    // The salon gets the rounding remainder, as in SQL: total - master + consumables.
    const master = calculateMasterShareExact(totalAmount, percentMaster, percentSalon);
    return fromMoneyCents(toMoneyCents(totalAmount) - toMoneyCents(master) + toMoneyCents(totalConsumables));
}

export function calculateBaseShares(
    totalAmount: number,
    totalConsumables: number,
    percentMaster: number,
    percentSalon: number,
): { masterShare: number; salonShare: number } {
    const masterShare = calculateBaseMasterShare(totalAmount, percentMaster, percentSalon);

    return {
        masterShare,
        // Assign the rounding remainder to the salon so the revenue split is conserved.
        salonShare: fromMoneyCents(toMoneyCents(totalAmount) - toMoneyCents(masterShare) + toMoneyCents(totalConsumables)),
    };
}

