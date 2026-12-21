import { DEFAULT_PERCENT_MASTER, DEFAULT_PERCENT_SALON } from '@core-domain/finance/defaults';
import { calculateTotalConsumables, calculateTotalDiscount, calculateTotalServiceAmount, calculateTotalTips } from '@core-domain/finance/items';

import { calculateShiftFinancials, type ShiftFinancials } from '@/lib/financeDomain/shift';
import { logDebug } from '@/lib/log';

type StaffShiftStatus = 'open' | 'closed';

export type StaffShiftSnapshot = {
    id: string;
    staff_id: string;
    biz_id: string;
    shift_date: string;
    status: StaffShiftStatus;
    opened_at: string | null;
};

export type CloseShiftItemInput = {
    serviceAmount?: number | null;
    amount?: number | null;
    consumablesAmount?: number | null;
    consumables_amount?: number | null;
    discountAmount?: number | null;
    tipAmount?: number | null;
};

export type StaffFinanceSettings = {
    percentMaster?: number | null;
    percentSalon?: number | null;
    hourlyRate?: number | null;
};

export type CloseStaffShiftInput = {
    now: Date;
    staff: StaffFinanceSettings;
    shift: StaffShiftSnapshot | null;
    /** The saved shift ledger. Totals come only from it: an empty ledger closes with 0 (R25-01). */
    items: CloseShiftItemInput[];
};

export type CloseStaffShiftDomainResult =
    | {
          kind: 'no_shift';
      }
    | {
          kind: 'already_closed';
          currentStatus: StaffShiftStatus;
      }
    | {
          kind: 'ok';
          totalAmount: number;
          totalConsumables: number;
          hoursWorked: number | null;
          financials: ShiftFinancials;
      };

/**
 * Доменный use-case закрытия смены с пересчётом часов и финансов.
 *
 * Не знает про Supabase, HTTP, RPC — только про:
 * - наличие/статус смены,
 * - настройки сотрудника,
 * - сохранённые позиции смены (items) — суммы считаются только из них,
 * - расчёт hoursWorked и ShiftFinancials.
 */
export function closeStaffShiftUseCase(
    input: CloseStaffShiftInput,
): CloseStaffShiftDomainResult {
    const { now, staff, shift, items } = input;

    if (!shift) {
        return { kind: 'no_shift' };
    }

    if (shift.status === 'closed') {
        return {
            kind: 'already_closed',
            currentStatus: shift.status,
        };
    }

    const percentMaster = Number(staff.percentMaster ?? DEFAULT_PERCENT_MASTER);
    const percentSalon = Number(staff.percentSalon ?? DEFAULT_PERCENT_SALON);
    const hourlyRate = staff.hourlyRate != null ? Number(staff.hourlyRate) : null;

    const safeItems = Array.isArray(items) ? items : [];

    // Money is numeric(12,2): totals are summed in tyiyn, never as floats (R25-02).
    const lines = safeItems.map((raw) => {
        const it = raw ?? {};
        return {
            serviceAmount: Number(it.serviceAmount ?? it.amount ?? 0),
            consumablesAmount: Number(it.consumablesAmount ?? it.consumables_amount ?? 0),
            discountAmount: Number(it.discountAmount ?? 0),
            tipAmount: Number(it.tipAmount ?? 0),
        };
    });
    const totalAmount = calculateTotalServiceAmount(lines);
    const totalConsumables = calculateTotalConsumables(lines);
    const totalDiscount = calculateTotalDiscount(lines);
    const totalTips = calculateTotalTips(lines);

    // Hours are always recorded, from the opening to the close time (manual, cron and auto-close alike), so
    // the master sees «Отработано» with or without an hourly rate; only the guarantee needs the rate
    // (calculateGuaranteedAmount ignores hours without one).
    let hoursWorked: number | null = null;

    if (shift.opened_at) {
        const openedAt = new Date(shift.opened_at);
        const diffMs = Math.max(0, now.getTime() - openedAt.getTime());
        hoursWorked = Number.isFinite(diffMs) ? Math.round((diffMs / (1000 * 60 * 60)) * 100) / 100 : null;

        logDebug('StaffShiftCloseUseCase', 'Hours calculation', {
            openedAt: shift.opened_at,
            openedAtDate: openedAt.toISOString(),
            now: now.toISOString(),
            diffMs,
            hoursWorked,
        });
    }

    const financials = calculateShiftFinancials({
        totalAmount,
        totalConsumables,
        totalDiscount,
        totalTips,
        percentMaster,
        percentSalon,
        hoursWorked,
        hourlyRate,
    });

    return {
        kind: 'ok',
        totalAmount,
        totalConsumables,
        hoursWorked,
        financials,
    };
}

