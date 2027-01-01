import { apiRequest } from '../../../lib/api';
import { addDaysToDate } from '../opsKit/dates';

/*
 * The website's business finance (/dashboard/finance): GET /api/dashboard/finance/all for every
 * master of the business, GET /api/dashboard/finance/[id]/stats for one master. All amounts are
 * the server's sums of the shifts; nothing is recomputed here.
 */

export type FinancePeriod = 'day' | 'month' | 'year';
export const FINANCE_PERIODS: FinancePeriod[] = ['day', 'month', 'year'];

/**
 * Open shifts of the period computed as if closed now (wave 2a, «предварительно»): kept apart from
 * the totals, which count closed shifts only. The salon share may be negative.
 */
export type PreliminaryStats = {
    shifts: number;
    totalAmount: number;
    totalMaster: number;
    totalSalon: number;
    totalConsumables: number;
    totalTips: number;
    totalTopup: number;
};

export type StaffStat = {
    staffId: string;
    staffName: string;
    isActive: boolean;
    shiftsCount: number;
    openShiftsCount: number;
    closedShiftsCount: number;
    totalAmount: number;
    totalMaster: number;
    totalSalon: number;
    totalConsumables: number;
    totalLateMinutes: number;
    /** Wave 2a (absent from an older server): closed shifts' tips and top-up, and the open shifts apart. */
    totalTips?: number;
    totalTopup?: number;
    preliminary?: PreliminaryStats | null;
};

export type TotalStats = {
    totalAmount: number;
    totalMaster: number;
    totalSalon: number;
    totalConsumables: number;
    totalLateMinutes: number;
    totalShifts: number;
    totalOpenShifts: number;
    totalClosedShifts: number;
    totalTips?: number;
    totalTopup?: number;
    preliminary?: PreliminaryStats | null;
};

export type AllStaffFinance = {
    dateFrom: string;
    branches: { id: string; name: string }[];
    staffStats: StaffStat[];
    totalStats: TotalStats | null;
    /** The open shifts of the period (also in totalStats.preliminary). */
    preliminary: PreliminaryStats | null;
};

/** The date of the request at the period's precision: 2026-11-26, 2026-11 or 2026 (web financePeriodDate). */
export function financePeriodDate(period: FinancePeriod, date: string): string {
    return period === 'day' ? date.slice(0, 10) : period === 'month' ? date.slice(0, 7) : date.split('-')[0];
}

/** A day anchor for a period value (web financeDateAnchor). */
export function financeDateAnchor(period: FinancePeriod, value: string): string {
    if (!value) return '';
    return period === 'month' ? `${value}-01` : period === 'year' ? `${value}-01-01` : value;
}

/** The anchor of the previous (-1) or next (+1) day, month or year. */
export function shiftFinanceAnchor(period: FinancePeriod, anchor: string, step: number): string {
    if (period === 'day') return addDaysToDate(anchor.slice(0, 10), step);
    const [yearText, monthText = '01'] = anchor.split('-');
    const year = Number(yearText);
    if (period === 'year') return `${year + step}-01-01`;
    const index = year * 12 + (Number(monthText) - 1) + step;
    const nextYear = Math.floor(index / 12);
    const nextMonth = (index % 12) + 1;
    return `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`;
}

type Envelope<T> = { ok?: boolean; data?: T; message?: string; error?: string };

function financeQuery(period: FinancePeriod, anchor: string | null, extra: Record<string, string> = {}): string {
    const params = [`period=${period}`];
    if (anchor) params.push(`date=${financePeriodDate(period, anchor)}`);
    for (const [key, value] of Object.entries(extra)) params.push(`${key}=${encodeURIComponent(value)}`);
    return params.join('&');
}

/** Every master's sums of the period; without `anchor` the server takes today of the business. */
export async function fetchAllStaffFinance(period: FinancePeriod, anchor: string | null, branchId: string): Promise<AllStaffFinance> {
    const query = financeQuery(period, anchor, branchId !== 'all' ? { branchId } : {});
    const response = await apiRequest<Envelope<Partial<AllStaffFinance>>>(`/api/dashboard/finance/all?${query}`);
    if (!response?.ok || !response.data) throw new Error(response?.message || response?.error || 'Finance response without data');
    return {
        dateFrom: response.data.dateFrom ?? '',
        branches: Array.isArray(response.data.branches)
            ? response.data.branches.map((branch) => ({ id: String(branch.id), name: String(branch.name) }))
            : [],
        staffStats: response.data.staffStats ?? [],
        totalStats: response.data.totalStats ?? null,
        preliminary: response.data.preliminary ?? response.data.totalStats?.preliminary ?? null,
    };
}

/** One branch of the daily cash report (GET /api/dashboard/finance/cash-report, wave 2a). */
export type CashReportBranch = {
    /** null: the «Без филиала» entry (money with neither a shift nor a staff branch, 2026-12-20). */
    branchId: string | null;
    branchName: string | null;
    cash: number;
    card: number;
    transfer: number;
    /** card + transfer; from 2026-12-20 it includes card and transfer tips (tipsNonCash). */
    nonCash: number;
    packageAmount: number;
    packageVisits: number;
    /** All tips of the day. */
    tips: number;
    /**
     * Tips by how they were paid (2026-12-20, docs/FINANCE_RULES.md): cash tips (a package line's tip
     * too) were handed to the master and are neither in the register nor accrued; card and transfer
     * tips are inside nonCash and accrued to the master. Both null from an older server that only
     * sends `tips`.
     */
    tipsCash: number | null;
    tipsNonCash: number | null;
    cashPayouts: number;
    /** Signed cash payout corrections of the day: a line of their own, not in expectedCash (0 from an older server). */
    cashCorrections: number;
    /** Priced packages sold that day in the branch, all and in cash (wave 2b); cash is in expectedCash. */
    packageSales: number;
    packageSalesCash: number;
    /**
     * Refunds of package sales cancelled that day (D2), all methods and the cash part; the cash part is
     * already taken off expectedCash (0 from an older server).
     */
    packageRefunds: number;
    packageRefundsCash: number;
    /** The part of the day's lines gift certificates paid: in none of the methods above (0 from an older server). */
    certificateAmount: number;
    /** Certificates sold and refunded that day by this branch; their cash is already counted in expectedCash. */
    certificateSales: number;
    certificateRefunds: number;
    expectedCash: number;
    linesCount: number;
    shiftsCount: number;
    openShifts: number;
};

/** Package sales without a branch (only in the all-branches report). */
export type UnassignedPackageSales = { total: number; cash: number; count: number };

export type CashReport = { date: string; branches: CashReportBranch[]; unassignedPackageSales: UnassignedPackageSales };

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0);

/** The cash of a day per branch (managers); without `date` the server takes today of the business. */
export async function fetchCashReport(date: string | null): Promise<CashReport> {
    const query = date ? `?date=${encodeURIComponent(date)}` : '';
    const response = await apiRequest<Envelope<{ date?: string; branches?: Partial<CashReportBranch>[]; unassignedPackageSales?: Partial<UnassignedPackageSales> | null }>>(`/api/dashboard/finance/cash-report${query}`);
    if (!response?.ok || !response.data) throw new Error(response?.message || response?.error || 'Cash report response without data');
    return {
        date: response.data.date ?? date ?? '',
        branches: (response.data.branches ?? []).map((branch) => ({
            branchId: typeof branch.branchId === 'string' && branch.branchId ? branch.branchId : null,
            branchName: typeof branch.branchName === 'string' && branch.branchName ? branch.branchName : null,
            cash: num(branch.cash),
            card: num(branch.card),
            transfer: num(branch.transfer),
            nonCash: num(branch.nonCash),
            packageAmount: num(branch.packageAmount),
            packageVisits: num(branch.packageVisits),
            tips: num(branch.tips),
            tipsCash: branch.tipsCash == null ? null : num(branch.tipsCash),
            tipsNonCash: branch.tipsNonCash == null ? null : num(branch.tipsNonCash),
            cashPayouts: num(branch.cashPayouts),
            cashCorrections: num(branch.cashCorrections),
            packageSales: num(branch.packageSales),
            packageSalesCash: num(branch.packageSalesCash),
            packageRefunds: num(branch.packageRefunds),
            packageRefundsCash: num(branch.packageRefundsCash),
            certificateAmount: num(branch.certificateAmount),
            certificateSales: num(branch.certificateSales),
            certificateRefunds: num(branch.certificateRefunds),
            expectedCash: num(branch.expectedCash),
            linesCount: num(branch.linesCount),
            shiftsCount: num(branch.shiftsCount),
            openShifts: num(branch.openShifts),
        })),
        unassignedPackageSales: {
            total: num(response.data.unassignedPackageSales?.total),
            cash: num(response.data.unassignedPackageSales?.cash),
            count: num(response.data.unassignedPackageSales?.count),
        },
    };
}
