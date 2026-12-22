import { DEFAULT_PERCENT_MASTER, DEFAULT_PERCENT_SALON } from '@core-domain/finance/defaults';
import { calculateTotalConsumables, calculateTotalDiscount, calculateTotalServiceAmount, calculateTotalTips } from '@core-domain/finance/items';
import { calculateShiftFinancials, type ShiftFinancials } from '@core-domain/finance/shift';

import { financeReportWorkedHours, type ReportShift } from '@/lib/finance/reportSnapshot';

type PreviewShift = Pick<ReportShift, 'opened_at' | 'day_start' | 'day_end' | 'reopen_close_cap' | 'items'> & {
    percent_master?: number | null; percent_salon?: number | null; hourly_rate?: number | null;
    terms_frozen_at?: string | null;
};
type PreviewStaff = { percent_master?: number | null; percent_salon?: number | null; hourly_rate?: number | null } | null | undefined;

/** A shift with frozen terms keeps its rate, even none; an older open shift falls back to the card. */
export function openShiftHourlyRate(shift: Pick<PreviewShift, 'hourly_rate' | 'terms_frozen_at'>, cardRate: number | null | undefined): number | null {
    const rate = shift.terms_frozen_at || shift.hourly_rate != null ? shift.hourly_rate : cardRate;
    return rate != null && Number(rate) > 0 ? Number(rate) : null;
}

/**
 * What an open shift would give if it were closed now («предварительно» in the period reports): the
 * same core-domain formula as the close, with the shift's own terms (frozen at open, 20261216090000)
 * and the staff card only as a fallback, the lines' discounts and tips, and the hours worked so far.
 */
export function previewOpenShift(shift: PreviewShift, staff: PreviewStaff, now = Date.now()): ShiftFinancials & { hoursWorked: number | null } {
    const lines = shift.items.map((item) => ({
        serviceAmount: Number(item.service_amount ?? 0),
        consumablesAmount: Number(item.consumables_amount ?? 0),
        discountAmount: Number(item.discount_amount ?? 0),
        tipAmount: Number(item.tip_amount ?? 0),
    }));
    const hourlyRate = openShiftHourlyRate(shift, staff?.hourly_rate);
    const hoursWorked = hourlyRate ? financeReportWorkedHours(shift, now) : null;
    const financials = calculateShiftFinancials({
        totalAmount: calculateTotalServiceAmount(lines),
        totalConsumables: calculateTotalConsumables(lines),
        totalDiscount: calculateTotalDiscount(lines),
        totalTips: calculateTotalTips(lines),
        percentMaster: Number(shift.percent_master ?? staff?.percent_master ?? DEFAULT_PERCENT_MASTER),
        percentSalon: Number(shift.percent_salon ?? staff?.percent_salon ?? DEFAULT_PERCENT_SALON),
        hoursWorked,
        hourlyRate,
    });
    return { ...financials, hoursWorked };
}
