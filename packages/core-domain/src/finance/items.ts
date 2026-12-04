/**
 * Расчёт сумм по позициям смены и корректировкам.
 */

import { fromMoneyCents, toMoneyCents } from './money';

export interface ShiftItem {
    serviceAmount?: number | null;
    consumablesAmount?: number | null;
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

