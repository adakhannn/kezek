import {
    calculateBaseShares,
    calculateDisplayShares,
    calculateTopupAmount,
    calculateTotalConsumables,
    calculateTotalDiscount,
    calculateTotalServiceAmount,
    calculateTotalTips,
    knownSharePercents,
} from '@core-domain/finance';

import type { Locale } from '../../i18n/locale';
import { linePaymentFields, parseTipAmount, type ShiftPaymentMethod } from '../../lib/shiftLine';
import { formatNumber } from '../../utils/format';
import type { WireShiftItem } from './api';
import type {
    FinanceBooking,
    FinanceServiceName,
    ManagedShift,
    ManagedShiftItem,
    StaffFinanceStatsPayload,
    StaffFinanceStatsPeriod,
    StaffFinanceStatsShift,
} from './types';

/**
 * Display of the manager's finance pages. Every figure comes from the server's ledger or from the
 * shared finance domain (@core-domain/finance), exactly as the website's useShiftCalculations and
 * StaffFinanceStatsSections compute it: a closed shift shows its stored shares, an open shift the
 * live split with the guarantee; period totals are the stats API's own totals.
 */

export type ShiftCalculations = {
    /** False for an open shift whose percent is unknown: the shares show «нет данных» (audit M17). */
    sharesKnown: boolean;
    totalAmount: number;
    totalConsumables: number;
    masterShare: number;
    salonShare: number;
    displayTotalAmount: number;
    /** Promotion discounts the salon pays (the master's percent is taken from turnover + discount). */
    totalDiscount: number;
    /** Tips: 100% to the master, apart from the share. */
    totalTips: number;
    /** «Доплата до минимума (из кассы салона)». */
    topupAmount: number;
};

export function shiftCalculations(
    items: ManagedShiftItem[],
    shift: ManagedShift | null,
    isOpen: boolean,
    staffPercentMaster: number | null | undefined,
    staffPercentSalon: number | null | undefined,
    currentGuaranteedAmount: number | null,
): ShiftCalculations {
    const totalAmount = calculateTotalServiceAmount(items);
    const totalConsumables = calculateTotalConsumables(items);
    const totalDiscount = calculateTotalDiscount(items);
    const totalTips = calculateTotalTips(items);

    // A closed shift shows the values stored in the database.
    if (!isOpen && shift) {
        const masterShare = typeof shift.master_share === 'number' && !Number.isNaN(shift.master_share) ? shift.master_share : 0;
        const salonShare = typeof shift.salon_share === 'number' && !Number.isNaN(shift.salon_share) ? shift.salon_share : 0;
        return {
            sharesKnown: true,
            totalAmount,
            totalConsumables,
            masterShare: Math.round(masterShare * 100) / 100,
            salonShare: Math.round(salonShare * 100) / 100,
            displayTotalAmount: shift.total_amount || 0,
            totalDiscount: typeof shift.discount_amount === 'number' ? shift.discount_amount : totalDiscount,
            totalTips: typeof shift.tips_amount === 'number' ? shift.tips_amount : totalTips,
            topupAmount: Number(shift.topup_amount ?? 0),
        };
    }

    // Terms frozen at open live on the shift (wave 2a); the staff card is the fallback; neither known: no split.
    const percents = knownSharePercents(shift, staffPercentMaster, staffPercentSalon);
    if (!percents) {
        return { sharesKnown: false, totalAmount, totalConsumables, masterShare: 0, salonShare: 0,
            displayTotalAmount: totalAmount, totalDiscount, totalTips, topupAmount: 0 };
    }
    const base = calculateBaseShares(totalAmount, totalConsumables, percents.master, percents.salon, totalDiscount);
    const shares = calculateDisplayShares(base.masterShare, base.salonShare, currentGuaranteedAmount, isOpen);
    return {
        sharesKnown: true,
        totalAmount,
        totalConsumables,
        masterShare: shares.masterShare,
        salonShare: shares.salonShare,
        displayTotalAmount: totalAmount,
        totalDiscount,
        totalTips,
        topupAmount: isOpen && currentGuaranteedAmount !== null ? calculateTopupAmount(currentGuaranteedAmount, base.masterShare) : 0,
    };
}

/** "Services and materials": the summary card's total and its two parts. */
export function shiftSummaryAmounts(values: { displayTotalAmount: number; totalConsumables: number }) {
    return {
        services: values.displayTotalAmount,
        consumables: values.totalConsumables,
        total: values.displayTotalAmount + values.totalConsumables,
    };
}

/** The guarantee line of the "to staff" card, or null when the shift has none. */
export function guaranteeLine(
    shift: ManagedShift | null,
    isOpen: boolean,
    hourlyRate: number | null,
    currentHoursWorked: number | null,
    currentGuaranteedAmount: number | null,
): number | null {
    if (isOpen && hourlyRate && currentHoursWorked !== null && currentGuaranteedAmount !== null) return currentGuaranteedAmount;
    if (!isOpen && shift?.hourly_rate && shift.hours_worked !== null && shift.hours_worked !== undefined
        && shift.guaranteed_amount !== null && shift.guaranteed_amount !== undefined) return shift.guaranteed_amount;
    return null;
}

export function formatAmount(value: number, locale: Locale): string {
    return formatNumber(value, locale);
}

/** '12,5%' / '25%' (en '12.5%'): one decimal at most, in the UI language; 0% without a turnover. */
export function formatShare(value: number, total: number, locale: Locale = 'ru'): string {
    if (total <= 0) return '0%';
    return `${formatNumber((value / total) * 100, locale, 1)}%`;
}

/** The period summary of /dashboard/staff/[id]/finance/stats. */
export function statsSummary(stats: StaffFinanceStatsPayload) {
    // Turnover is what clients paid for services (docs/FINANCE_RULES.md): the shares are percents of it.
    // Consumables are paid on top and go to the salon, so they are not part of it.
    const turnover = stats.totalAmount;
    const topup = stats.totalTopupAmount ?? stats.shifts.reduce((sum, shift) =>
        sum + (shift.topup_amount ?? Math.max(0, shift.guaranteed_amount - (shift.base_master_share ?? shift.master_share))), 0);
    return {
        turnover,
        topup,
        guaranteeUsed: topup > 0,
        flags: {
            lateMinutes: stats.totalLateMinutes > 0 ? stats.totalLateMinutes : null,
            consumables: stats.totalConsumables > 0 ? stats.totalConsumables : null,
            guarantee: topup > 0 ? topup : null,
        },
    };
}

/**
 * What a shift card shows as the master's money: the stored final share (master_share already
 * includes the hourly-minimum top-up), the same figure the master sees in the app and on the site.
 */
export function shiftEmployeeAmount(shift: StaffFinanceStatsShift): number {
    return shift.master_share;
}

/** The stats request's date parameter for a period (useStaffFinanceStatsData). */
export function statsDateParam(period: StaffFinanceStatsPeriod, date: string): string {
    if (period === 'year') return date.split('-')[0] ?? date;
    if (period === 'month') return date.length >= 7 ? date.substring(0, 7) : date;
    if (date.length === 7) return `${date}-01`;
    if (date.length === 4) return `${date}-01-01`;
    return date;
}

/** The reference date moved by one period (day, month or year). */
export function shiftStatsDate(period: StaffFinanceStatsPeriod, date: string, step: number): string {
    const [year, month, day] = date.split('-').map(Number);
    if (period === 'year') return `${year + step}-01-01`;
    if (period === 'month') {
        const value = new Date(Date.UTC(year, month - 1 + step, 1));
        return value.toISOString().slice(0, 10);
    }
    const value = new Date(Date.UTC(year, month - 1, day + step));
    return value.toISOString().slice(0, 10);
}

export type HoursResult = { ok: true; hours: number } | { ok: false };

/** The shift card's hours correction: a number from 0 to the length of the shift's day. */
export function parseShiftHours(input: string, dayHours: number): HoursResult {
    const raw = input.trim().replace(',', '.');
    const value = Number(raw);
    if (!raw || !Number.isFinite(value) || value < 0 || value > dayHours) return { ok: false };
    return { ok: true, hours: value };
}

/** The items as the save and close commands carry them (wireItems of the website). */
export function wireShiftItems(items: ManagedShiftItem[]): WireShiftItem[] {
    return items.map((item) => ({
        ...(item.id ? { id: item.id } : {}),
        ...(item.clientId ? { clientId: item.clientId } : {}),
        clientName: item.clientName,
        serviceName: dedupeServiceNames(item.serviceName) || item.serviceName || '',
        serviceAmount: item.serviceAmount,
        consumablesAmount: item.consumablesAmount,
        bookingId: item.bookingId ?? null,
        ...linePaymentFields(item.paymentMethod, item.tipAmount),
    }));
}

/** "A + A + B" → "A + B" (deduplicateServiceNameString). */
export function dedupeServiceNames(value: string | null | undefined): string {
    if (!value) return '';
    const seen = new Set<string>();
    return value.split('+').map((part) => part.trim()).filter((part) => {
        if (!part || seen.has(part)) return false;
        seen.add(part);
        return true;
    }).join(' + ');
}

export function serviceTitle(service: FinanceServiceName | string, locale: Locale): string {
    if (typeof service === 'string') return service;
    if (locale === 'ky' && service.name_ky) return service.name_ky;
    if (locale === 'en' && service.name_en) return service.name_en;
    return service.name_ru;
}

/** Service names of a booking, in the app language, joined like the website's client list. */
export function bookingServiceName(booking: FinanceBooking, locale: Locale): string {
    const services = Array.isArray(booking.services) ? booking.services : booking.services ? [booking.services] : [];
    return services.map((service) => serviceTitle(service, locale)).filter(Boolean).join(' + ');
}

export type ShiftItemDraft = {
    clientName: string;
    serviceName: string;
    serviceAmount: string;
    consumablesAmount: string;
    bookingId: string | null;
    paymentMethod: ShiftPaymentMethod;
    tipAmount: string;
};

export type ShiftItemDraftResult = { ok: true; item: Omit<ManagedShiftItem, 'id' | 'clientId' | 'createdAt' | 'discountAmount'> } | { ok: false; error: 'amount' | 'client' };

const MAX_AMOUNT = 100_000_000;

/** A client row from the editor: amounts 0–100 000 000; a row without a booking needs a client name or label. */
export function shiftItemFromDraft(draft: ShiftItemDraft, autoClientLabel: string): ShiftItemDraftResult {
    const serviceAmount = Number(draft.serviceAmount.trim().replace(',', '.') || 0);
    const consumablesAmount = Number(draft.consumablesAmount.trim().replace(',', '.') || 0);
    const tipAmount = parseTipAmount(draft.tipAmount);
    if (!Number.isFinite(serviceAmount) || !Number.isFinite(consumablesAmount) || tipAmount === null
        || serviceAmount < 0 || consumablesAmount < 0 || serviceAmount > MAX_AMOUNT || consumablesAmount > MAX_AMOUNT) {
        return { ok: false, error: 'amount' };
    }
    const clientName = draft.clientName.trim() || (draft.bookingId ? '' : autoClientLabel);
    return {
        ok: true,
        item: {
            clientName,
            serviceName: dedupeServiceNames(draft.serviceName.trim()),
            serviceAmount,
            consumablesAmount,
            bookingId: draft.bookingId,
            // A package line keeps its method (set by the server); the others take the chosen one.
            paymentMethod: draft.paymentMethod,
            tipAmount,
        },
    };
}
