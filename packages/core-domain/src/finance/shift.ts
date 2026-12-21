/**
 * Полный расчёт финансов смены.
 */

import { calculateGuaranteedAmount, calculateTopupAmount } from './guarantee';
import { fromMoneyCents, toMoneyCents } from './money';
import type { PaymentMode } from './modes';
import { calculateBaseShares } from './shares';
import { DEFAULT_PERCENT_MASTER, DEFAULT_PERCENT_SALON } from './defaults';

export interface ShiftFinancials {
    totalAmount: number;
    totalConsumables: number;
    /** Promotion/package benefits of the lines; the master's percent is taken from totalAmount + totalDiscount. */
    totalDiscount: number;
    /** Tips: 100% to the master, outside the turnover, the percentage and finalMasterShare. */
    totalTips: number;
    baseMasterShare: number;
    baseSalonShare: number;
    guaranteedAmount: number;
    topupAmount: number;
    finalMasterShare: number;
    finalSalonShare: number;
    normalizedPercentMaster: number;
    normalizedPercentSalon: number;
}

export interface CalculateShiftFinancialsOptions {
    totalAmount: number;
    totalConsumables: number;
    percentMaster: number;
    percentSalon: number;
    hoursWorked: number | null;
    hourlyRate: number | null;
    paymentMode?: PaymentMode;
    totalDiscount?: number | null;
    totalTips?: number | null;
}

export function calculateShiftFinancials(
    options: CalculateShiftFinancialsOptions,
): ShiftFinancials {
    const {
        totalAmount,
        totalConsumables,
        percentMaster,
        percentSalon,
        hoursWorked,
        hourlyRate,
        paymentMode = 'percent_with_guarantee',
    } = options;
    const totalDiscount = fromMoneyCents(Math.max(0, toMoneyCents(options.totalDiscount ?? 0)));
    const totalTips = fromMoneyCents(Math.max(0, toMoneyCents(options.totalTips ?? 0)));

    const safeMaster = Number.isFinite(percentMaster) && percentMaster >= 0 ? percentMaster : DEFAULT_PERCENT_MASTER;
    const safeSalon = Number.isFinite(percentSalon) && percentSalon >= 0 ? percentSalon : DEFAULT_PERCENT_SALON;
    const percentSum = safeMaster + safeSalon || 100;
    const normalizedPercentMaster = (safeMaster / percentSum) * 100;
    const normalizedPercentSalon = (safeSalon / percentSum) * 100;

    const { masterShare: baseMasterShare, salonShare: baseSalonShare } = calculateBaseShares(
        totalAmount,
        totalConsumables,
        percentMaster,
        percentSalon,
        totalDiscount,
    );

    if (paymentMode === 'percent_only') {
        return {
            totalAmount,
            totalConsumables,
            totalDiscount,
            totalTips,
            baseMasterShare,
            baseSalonShare,
            guaranteedAmount: 0,
            topupAmount: 0,
            finalMasterShare: Math.round(baseMasterShare * 100) / 100,
            finalSalonShare: Math.round(baseSalonShare * 100) / 100,
            normalizedPercentMaster,
            normalizedPercentSalon,
        };
    }

    const guaranteedAmount = calculateGuaranteedAmount(hoursWorked, hourlyRate);
    const topupAmount = calculateTopupAmount(guaranteedAmount, baseMasterShare);

    const finalMasterShare = guaranteedAmount > baseMasterShare ? guaranteedAmount : baseMasterShare;
    // The salon share may be negative: the salon pays the hourly minimum top-up out of its cash
    // (FINANCE_RULES 7). Master + salon = turnover + consumables.
    const finalSalonShare = fromMoneyCents(toMoneyCents(baseSalonShare) - toMoneyCents(topupAmount));

    return {
        totalAmount,
        totalConsumables,
        totalDiscount,
        totalTips,
        baseMasterShare,
        baseSalonShare,
        guaranteedAmount,
        topupAmount,
        finalMasterShare: Math.round(finalMasterShare * 100) / 100,
        finalSalonShare: Math.round(finalSalonShare * 100) / 100,
        normalizedPercentMaster,
        normalizedPercentSalon,
    };
}

