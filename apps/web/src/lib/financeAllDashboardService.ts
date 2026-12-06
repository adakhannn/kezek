import { addMoney, sumMoney } from '@core-domain/finance/money';

import { publicErrorMessage } from '@/lib/apiErrorHandler';
import { previewOpenShift } from '@/lib/finance/openShiftPreview';
import { readFinanceReport, readFinanceReportToday, type FinanceReport, type ReportClient } from '@/lib/finance/reportSnapshot';
import { logError } from '@/lib/log';
import { validateQuery } from '@/lib/validation/apiValidation';
import { financeAllQuerySchema } from '@/lib/validation/schemas';

type Period = 'day' | 'month' | 'year';

/** Open shifts of the period, computed as if closed now: «предварительно», never in the totals. */
export type FinancePreliminary = {
    shifts: number; totalAmount: number; totalMaster: number; totalSalon: number; totalConsumables: number;
    totalTips: number; totalTopup: number; totalLateMinutes: number;
};
type StaffFinanceRow = {
    staffId: string; staffName: string | null; isActive: boolean;
    shiftsCount: number; openShiftsCount: number; closedShiftsCount: number;
    /** Closed shifts only. */
    totalAmount: number; totalMaster: number; totalSalon: number; totalConsumables: number; totalLateMinutes: number;
    totalTips: number; totalTopup: number;
    preliminary: FinancePreliminary;
};
const emptyPreliminary = (): FinancePreliminary => ({ shifts: 0, totalAmount: 0, totalMaster: 0, totalSalon: 0, totalConsumables: 0, totalTips: 0, totalTopup: 0, totalLateMinutes: 0 });
function addPreliminary(target: FinancePreliminary, shift: ReturnType<typeof previewOpenShift>, lateMinutes: number) {
    target.shifts += 1;
    target.totalAmount = addMoney(target.totalAmount, shift.totalAmount);
    target.totalMaster = addMoney(target.totalMaster, shift.finalMasterShare);
    target.totalSalon = addMoney(target.totalSalon, shift.finalSalonShare);
    target.totalConsumables = addMoney(target.totalConsumables, shift.totalConsumables);
    target.totalTips = addMoney(target.totalTips, shift.totalTips);
    target.totalTopup = addMoney(target.totalTopup, shift.topupAmount);
    target.totalLateMinutes += lateMinutes;
}

type FinanceAllResult =
    | {
          ok: false;
          statusCode: 400 | 500;
          errorType: 'validation' | 'internal';
          message: string;
          details?: Record<string, unknown>;
      }
    | {
          ok: true;
          data: Record<string, unknown>;
      };

export async function runFinanceAllDashboard({
    req,
    admin,
    bizId,
}: {
    req: Request;
    supabase: unknown;
    admin: ReportClient;
    bizId: string;
}): Promise<FinanceAllResult> {
    const url = new URL(req.url);
    const queryValidation = validateQuery(url, financeAllQuerySchema);
    if (!queryValidation.success) {
        const validationJson = (await queryValidation.response.json()) as {
            message?: string;
            errors?: unknown;
        };
        return {
            ok: false,
            statusCode: 400,
            errorType: 'validation',
            message: validationJson.message || 'Validation failed',
            details: validationJson as Record<string, unknown>,
        };
    }

    const { period, date: dateParam, branchId } = queryValidation.data;
    const periodTyped = (period || 'day') as Period;
    let date: string;
    try { date = dateParam || await readFinanceReportToday(admin, bizId); }
    catch (error) {
        logError('FinanceAll', 'Failed to read the finance report calendar', error);
        return { ok: false, statusCode: 500, errorType: 'internal', message: 'Не удалось получить бизнес-календарь отчёта' };
    }
    const { dateFrom, dateTo } = resolveDateRange(periodTyped, date);

    let report: FinanceReport;
    try { report = await readFinanceReport(admin, { bizId, dateFrom, dateTo, branchId }); }
    catch (error) {
        logError('FinanceAll', 'Failed to read complete finance snapshot', error);
        return { ok: false, statusCode: 500, errorType: 'internal', message: publicErrorMessage(error, 'Не удалось получить финансовую статистику') };
    }
    const { branches, staff: staffList, shifts: openShifts } = report;
    const closedByStaff = new Map(report.closedStats.map(row => [row.staff_id, row]));
    const shiftsByStaff = new Map<string, typeof openShifts>();
    for (const shift of openShifts) {
        const rows = shiftsByStaff.get(shift.staff_id) ?? [];
        rows.push(shift); shiftsByStaff.set(shift.staff_id, rows);
    }

    // Closed shifts are the totals; open shifts are shown apart as «предварительно» (FINANCE_RULES):
    // their amounts change until the close.
    const staffStats: StaffFinanceRow[] = staffList.map((staff) => {
        const sqlStats = closedByStaff.get(staff.id);
        const closedShiftsCount = sqlStats?.closed_shifts || 0;
        const staffOpenShifts = shiftsByStaff.get(staff.id) ?? [];
        const preliminary = emptyPreliminary();
        for (const shift of staffOpenShifts) addPreliminary(preliminary, previewOpenShift(shift, staff), Number(shift.late_minutes ?? 0));
        return {
            staffId: staff.id,
            staffName: staff.full_name,
            isActive: staff.is_active,
            shiftsCount: closedShiftsCount + staffOpenShifts.length,
            openShiftsCount: staffOpenShifts.length,
            closedShiftsCount,
            totalAmount: Number(sqlStats?.total_amount ?? 0),
            totalMaster: Number(sqlStats?.total_master ?? 0),
            totalSalon: Number(sqlStats?.total_salon ?? 0),
            totalConsumables: Number(sqlStats?.total_consumables ?? 0),
            totalLateMinutes: Number(sqlStats?.total_late_minutes ?? 0),
            totalTips: Number(sqlStats?.total_tips ?? 0),
            totalTopup: Number(sqlStats?.total_topup ?? 0),
            preliminary,
        };
    });

    const sum = (pick: (entry: StaffFinanceRow) => number) => sumMoney(staffStats.map(pick));
    const preliminary = emptyPreliminary();
    for (const entry of staffStats) {
        preliminary.shifts += entry.preliminary.shifts;
        preliminary.totalAmount = addMoney(preliminary.totalAmount, entry.preliminary.totalAmount);
        preliminary.totalMaster = addMoney(preliminary.totalMaster, entry.preliminary.totalMaster);
        preliminary.totalSalon = addMoney(preliminary.totalSalon, entry.preliminary.totalSalon);
        preliminary.totalConsumables = addMoney(preliminary.totalConsumables, entry.preliminary.totalConsumables);
        preliminary.totalTips = addMoney(preliminary.totalTips, entry.preliminary.totalTips);
        preliminary.totalTopup = addMoney(preliminary.totalTopup, entry.preliminary.totalTopup);
        preliminary.totalLateMinutes += entry.preliminary.totalLateMinutes;
    }
    const totalStats = {
        totalAmount: sum(entry => entry.totalAmount),
        totalMaster: sum(entry => entry.totalMaster),
        totalSalon: sum(entry => entry.totalSalon),
        totalConsumables: sum(entry => entry.totalConsumables),
        totalTips: sum(entry => entry.totalTips),
        totalTopup: sum(entry => entry.totalTopup),
        totalLateMinutes: staffStats.reduce((total, entry) => total + entry.totalLateMinutes, 0),
        totalShifts: staffStats.reduce((total, entry) => total + entry.shiftsCount, 0),
        totalOpenShifts: staffStats.reduce((total, entry) => total + entry.openShiftsCount, 0),
        totalClosedShifts: staffStats.reduce((total, entry) => total + entry.closedShiftsCount, 0),
        preliminary,
    };

    return {
        ok: true,
        data: {
            period,
            dateFrom,
            dateTo,
            branchId: branchId || null,
            branches: branches.map((branch) => ({
                id: branch.id,
                name: branch.name,
            })),
            staffStats,
            totalStats,
        },
    };
}

function resolveDateRange(period: Period, date: string) {
    if (period === 'day') {
        return { dateFrom: date, dateTo: date };
    }

    if (period === 'month') {
        const [year, month] = date.split('-');
        const lastDay = new Date(Number(year), Number(month), 0).getDate();
        return {
            dateFrom: `${year}-${month}-01`,
            dateTo: `${year}-${month}-${String(lastDay).padStart(2, '0')}`,
        };
    }

    const year = date.split('-')[0];
    return {
        dateFrom: `${year}-01-01`,
        dateTo: `${year}-12-31`,
    };
}

