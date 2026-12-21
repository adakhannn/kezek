/**
 * Exact money arithmetic shared by the website, the app and the SQL shift commands.
 *
 * Money is numeric(12,2) in the database. Summing JS floats leaves 0.30000000000000004 behind, and a
 * float percentage gives a different master share than SQL (50 som at 57/43: SQL 29, floats 28).
 * Everything here works on integers: amounts in tyiyn (1/100 som), percentages scaled by 10^6.
 */

import { DEFAULT_PERCENT_MASTER, DEFAULT_PERCENT_SALON } from './defaults';

const PERCENT_SCALE = 1_000_000;

function finiteOrZero(value: number | null | undefined): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Som -> integer tyiyn (1048.05 -> 104805). */
export function toMoneyCents(value: number | null | undefined): number {
    return Math.round(finiteOrZero(value) * 100);
}

/** Integer tyiyn -> som with at most two decimals. */
export function fromMoneyCents(cents: number): number {
    return cents / 100;
}

/** Sum of amounts without float drift: 1048.05 + 850.15 is 1898.2, not 1898.1999999999998. */
export function sumMoney(values: ReadonlyArray<number | null | undefined>): number {
    let cents = 0;
    for (const value of values) cents += toMoneyCents(value);
    return fromMoneyCents(cents);
}

/** a + b in money, exactly. */
export function addMoney(a: number | null | undefined, b: number | null | undefined): number {
    return fromMoneyCents(toMoneyCents(a) + toMoneyCents(b));
}

/**
 * The percentage pair the SQL shift commands use: a missing, negative or non-finite value falls back to
 * 60 / 40, and 0 / 0 divides by 100 (both shares 0 of the revenue go to the salon).
 */
export function effectivePercentages(
    percentMaster: number | null | undefined,
    percentSalon: number | null | undefined,
): { master: number; salon: number; sum: number } {
    const master = typeof percentMaster === 'number' && Number.isFinite(percentMaster) && percentMaster >= 0 ? percentMaster : DEFAULT_PERCENT_MASTER;
    const salon = typeof percentSalon === 'number' && Number.isFinite(percentSalon) && percentSalon >= 0 ? percentSalon : DEFAULT_PERCENT_SALON;
    return { master, salon, sum: master + salon === 0 ? 100 : master + salon };
}

/**
 * The master's base share of the service revenue, in whole som, exactly as SQL stores it:
 * `round(total * pm / (pm + ps))` — numeric arithmetic, half rounded away from zero.
 * The salon gets the rest (`total - master`), so the revenue is always conserved.
 */
export function calculateMasterShareExact(
    totalAmount: number,
    percentMaster: number | null | undefined,
    percentSalon: number | null | undefined,
): number {
    const { master, sum } = effectivePercentages(percentMaster, percentSalon);
    const totalCents = toMoneyCents(totalAmount);
    if (totalCents === 0 || master === 0) return 0;
    const sign = totalCents < 0 ? -1 : 1;
    const numerator = BigInt(Math.abs(totalCents)) * BigInt(Math.round(master * PERCENT_SCALE));
    // total(som) * pm / sum = totalCents * pm / (sum * 100)
    const denominator = BigInt(Math.round(sum * PERCENT_SCALE)) * BigInt(100);
    const two = BigInt(2);
    // Half away from zero on the absolute value: floor((2n + d) / 2d).
    const rounded = (two * numerator + denominator) / (two * denominator);
    return sign * Number(rounded);
}
