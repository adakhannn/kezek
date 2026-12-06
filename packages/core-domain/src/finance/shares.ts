/**
 * Расчёт базовых долей мастера и салона.
 */

import { calculateMasterShareExact, fromMoneyCents, toMoneyCents } from './money';

/**
 * The master's base share: round((turnover + discount) x percent), half up, exactly as the SQL shift
 * commands store it. The discount (promotion/package benefit) is paid by the salon, not the master.
 */
export function calculateBaseMasterShare(
    totalAmount: number,
    percentMaster: number,
    percentSalon: number,
    totalDiscount = 0,
): number {
    return calculateMasterShareExact(fromMoneyCents(toMoneyCents(totalAmount) + toMoneyCents(totalDiscount)), percentMaster, percentSalon);
}

export function calculateBaseSalonShare(
    totalAmount: number,
    totalConsumables: number,
    percentMaster: number,
    percentSalon: number,
    totalDiscount = 0,
): number {
    // The salon gets the rest, as in SQL: total - master + consumables (negative when a discount is large).
    const master = calculateBaseMasterShare(totalAmount, percentMaster, percentSalon, totalDiscount);
    return fromMoneyCents(toMoneyCents(totalAmount) - toMoneyCents(master) + toMoneyCents(totalConsumables));
}

export function calculateBaseShares(
    totalAmount: number,
    totalConsumables: number,
    percentMaster: number,
    percentSalon: number,
    totalDiscount = 0,
): { masterShare: number; salonShare: number } {
    const masterShare = calculateBaseMasterShare(totalAmount, percentMaster, percentSalon, totalDiscount);

    return {
        masterShare,
        // Assign the rounding remainder to the salon so the revenue split is conserved.
        salonShare: fromMoneyCents(toMoneyCents(totalAmount) - toMoneyCents(masterShare) + toMoneyCents(totalConsumables)),
    };
}

