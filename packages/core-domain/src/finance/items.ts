/**
 * Расчёт сумм по позициям смены и корректировкам.
 */

import { fromMoneyCents, toMoneyCents } from './money';

/** A shift line. Tips go 100% to the master and are outside the turnover; the discount is the promotion
 * or package benefit the salon pays for (the master's percent is taken from turnover + discount). */
export interface ShiftItem {
    serviceAmount?: number | null;
    consumablesAmount?: number | null;
    discountAmount?: number | null;
    tipAmount?: number | null;
}

/** The payment methods of a shift line (staff_shift_items.payment_method). */
export const SHIFT_PAYMENT_METHODS = ['cash', 'card', 'transfer', 'package'] as const;
export type ShiftPaymentMethod = (typeof SHIFT_PAYMENT_METHODS)[number];

export function isShiftPaymentMethod(value: unknown): value is ShiftPaymentMethod {
    return typeof value === 'string' && (SHIFT_PAYMENT_METHODS as readonly string[]).includes(value);
}

function sumNonNegative(items: ShiftItem[], pick: (item: ShiftItem) => number | null | undefined): number {
    return fromMoneyCents(items.reduce((sum, it) => {
        const amount = pick(it ?? {});
        return sum + (typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 ? toMoneyCents(amount) : 0);
    }, 0));
}

/** Sum of the lines' discounts (promotion/package benefits the salon pays for). */
export function calculateTotalDiscount(items: ShiftItem[]): number {
    return sumNonNegative(items, (item) => item.discountAmount);
}

/** Sum of the lines' tips (100% to the master, outside the turnover and the percentage). */
export function calculateTotalTips(items: ShiftItem[]): number {
    return sumNonNegative(items, (item) => item.tipAmount);
}

export interface ShiftAdjustment {
    serviceDelta?: number | null;
    consumablesDelta?: number | null;
}

export function calculateTotalServiceAmount(items: ShiftItem[]): number {
    return fromMoneyCents(items.reduce((sum, it) => {
        const amount =
            typeof it.serviceAmount === 'number' && !Number.isNaN(it.serviceAmount)
                ? it.serviceAmount
                : 0;
        return sum + (amount >= 0 ? toMoneyCents(amount) : 0);
    }, 0));
}

export function calculateTotalConsumables(items: ShiftItem[]): number {
    return fromMoneyCents(items.reduce((sum, it) => {
        const amount =
            typeof it.consumablesAmount === 'number' && !Number.isNaN(it.consumablesAmount)
                ? it.consumablesAmount
                : 0;
        return sum + (amount >= 0 ? toMoneyCents(amount) : 0);
    }, 0));
}

export function applyAdjustmentsToTotals(
    baseTotalAmount: number,
    baseTotalConsumables: number,
    adjustments: ShiftAdjustment[],
): { totalAmount: number; totalConsumables: number } {
    if (!adjustments.length) {
        return {
            totalAmount: baseTotalAmount,
            totalConsumables: baseTotalConsumables,
        };
    }

    type Deltas = { serviceDelta: number; consumablesDelta: number };
    const deltas: Deltas = adjustments.reduce<Deltas>(
        (acc, adj) => {
            const service =
                typeof adj.serviceDelta === 'number' && !Number.isNaN(adj.serviceDelta)
                    ? adj.serviceDelta
                    : 0;
            const consumables =
                typeof adj.consumablesDelta === 'number' && !Number.isNaN(adj.consumablesDelta)
                    ? adj.consumablesDelta
                    : 0;

            return {
                serviceDelta: acc.serviceDelta + toMoneyCents(service),
                consumablesDelta: acc.consumablesDelta + toMoneyCents(consumables),
            };
        },
        { serviceDelta: 0, consumablesDelta: 0 },
    );

    const totalAmount = fromMoneyCents(Math.max(0, toMoneyCents(baseTotalAmount) + deltas.serviceDelta));
    const totalConsumables = fromMoneyCents(Math.max(0, toMoneyCents(baseTotalConsumables) + deltas.consumablesDelta));

    return { totalAmount, totalConsumables };
}

