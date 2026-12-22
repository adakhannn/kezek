/**
 * Расчёт гарантированной суммы и доплаты (topup).
 */

import { fromMoneyCents, toMoneyCents } from './money';

const HOURS_SCALE = 1_000_000;

export function calculateGuaranteedAmount(
    hoursWorked: number | null,
    hourlyRate: number | null,
): number {
    if (!hoursWorked || !hourlyRate || hoursWorked <= 0 || hourlyRate <= 0) {
        return 0;
    }

    // On integers, as SQL does it: a float product gives 3.01 for 0.03 h x 100.50, numeric gives 3.02.
    return fromMoneyCents(Math.round((Math.round(hoursWorked * HOURS_SCALE) * toMoneyCents(hourlyRate)) / HOURS_SCALE));
}

export function calculateTopupAmount(
    guaranteedAmount: number,
    baseMasterShare: number,
): number {
    if (guaranteedAmount > baseMasterShare) {
        return Math.round((guaranteedAmount - baseMasterShare) * 100) / 100;
    }
    return 0;
}


/** The financial date is a local calendar day; DST may make it 23 or 25 hours. */
export function isShiftDurationWithinDay(hoursWorked: number | null, dayHours: number): boolean {
    return Number.isFinite(dayHours) && dayHours > 0 && (hoursWorked === null || (Number.isFinite(hoursWorked) && hoursWorked >= 0 && hoursWorked <= dayHours));
}
