// apps/web/src/app/staff/finance/hooks/useShiftCalculations.ts

import { useMemo } from 'react';

import type { ShiftItem, Shift } from '../types';

import {
    calculateTotalServiceAmount,
    calculateTotalConsumables,
    calculateBaseShares,
    calculateDisplayShares,
    calculateTopupAmount,
    calculateTotalDiscount,
    calculateTotalTips,
} from '@/lib/financeDomain';

export interface ShiftCalculations {
    totalAmount: number;
    totalConsumables: number;
    masterShare: number;
    salonShare: number;
    displayTotalAmount: number;
    /** Promotion/package benefits: the master's percent is taken from turnover + discount. */
    totalDiscount: number;
    /** Tips: 100% to the master, shown apart from the share. */
    totalTips: number;
    /** «Доплата до минимума»: what the salon adds so the master gets the hourly minimum. */
    topupAmount: number;
}

/**
 * Хук для расчета финансовых показателей смены
 * Оптимизирован: использует чистые функции и стабильные зависимости
 */
export function useShiftCalculations(
    items: ShiftItem[],
    shift: Shift | null,
    isOpen: boolean,
    staffPercentMaster: number,
    staffPercentSalon: number,
    _hourlyRate: number | null,
    currentGuaranteedAmount: number | null
): ShiftCalculations {
    return useMemo(() => {
        // Вычисляем суммы
        const totalAmount = calculateTotalServiceAmount(items);
        const totalConsumables = calculateTotalConsumables(items);
        const totalDiscount = calculateTotalDiscount(items);
        const totalTips = calculateTotalTips(items);

        // Для закрытой смены используем сохранённые значения из БД
        if (!isOpen && shift) {
            const masterShare = typeof shift.master_share === 'number' && !isNaN(shift.master_share)
                ? shift.master_share
                : 0;
            const salonShare = typeof shift.salon_share === 'number' && !isNaN(shift.salon_share)
                ? shift.salon_share
                : 0;
            
            return {
                totalAmount,
                totalConsumables,
                masterShare: Math.round(masterShare * 100) / 100,
                salonShare: Math.round(salonShare * 100) / 100,
                displayTotalAmount: isOpen ? totalAmount : (shift.total_amount || 0),
                totalDiscount: typeof shift.discount_amount === 'number' ? shift.discount_amount : totalDiscount,
                totalTips: typeof shift.tips_amount === 'number' ? shift.tips_amount : totalTips,
                topupAmount: Number(shift.topup_amount ?? 0),
            };
        }

        // Terms frozen at open live on the shift (20261216090000); the staff card is the fallback.
        const percentMaster = typeof shift?.percent_master === 'number' ? shift.percent_master : staffPercentMaster;
        const percentSalon = typeof shift?.percent_salon === 'number' ? shift.percent_salon : staffPercentSalon;
        const { masterShare: baseMasterShare, salonShare: baseSalonShare } = calculateBaseShares(
            totalAmount,
            totalConsumables,
            percentMaster,
            percentSalon,
            totalDiscount,
        );

        // Для открытой смены вычисляем с учетом гарантий
        const { masterShare, salonShare } = calculateDisplayShares(
            baseMasterShare,
            baseSalonShare,
            currentGuaranteedAmount,
            isOpen
        );

        return {
            totalAmount,
            totalConsumables,
            masterShare,
            salonShare,
            displayTotalAmount: totalAmount,
            totalDiscount,
            totalTips,
            topupAmount: isOpen && currentGuaranteedAmount !== null ? calculateTopupAmount(currentGuaranteedAmount, baseMasterShare) : 0,
        };
    }, [
        items,
        shift,
        isOpen,
        staffPercentMaster,
        staffPercentSalon,
        currentGuaranteedAmount,
    ]);
}

