import { apiRequest } from '../../../lib/api';

/*
 * Visit packages as a prepayment (docs/FINANCE_RULES.md «Пакеты визитов», wave 2b):
 *   GET  /api/dashboard/finance/packages?dateFrom&dateTo&branchId   «Продажи пакетов», the advance, the visits
 *   POST /api/dashboard/visit-packages/uses/[id]/revert { reason }   «Отменить списание» (3–500 characters)
 * Sales are money of the sale day, not service turnover; the server sums everything.
 */

export type PackageSale = {
    id: string;
    soldAt: string;
    clientName: string | null;
    planName: string | null;
    salePrice: number;
    paymentMethod: string;
    soldByName: string | null;
};

export type PackageUse = {
    id: string;
    usedAt: string;
    clientName: string | null;
    planName: string | null;
    visitAmount: number | null;
    prepaid: boolean;
    revertedAt: string | null;
    revertReason: string | null;
    revertedByName: string | null;
};

export type PackagesFinance = {
    sales: { count: number; total: number; cash: number; card: number; transfer: number };
    advanceRemaining: number;
    advancePackages: number;
    expiredUnused: number;
    salesList: PackageSale[];
    uses: PackageUse[];
};

type Envelope<T> = { ok?: boolean; data?: T; message?: string; error?: string };

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0);
const str = (value: unknown) => (typeof value === 'string' ? value : '');
const strOrNull = (value: unknown) => (typeof value === 'string' && value.trim() ? value : null);

/** The answer of the report; an answer without `sales` is an error, not an empty report. */
export function parsePackagesFinance(data: unknown): PackagesFinance {
    const value = (data ?? {}) as Record<string, unknown>;
    const sales = value.sales as Record<string, unknown> | undefined;
    if (!sales || typeof sales !== 'object') throw new Error('Package report without sales');
    return {
        sales: { count: num(sales.count), total: num(sales.total), cash: num(sales.cash), card: num(sales.card), transfer: num(sales.transfer) },
        advanceRemaining: num(value.advanceRemaining),
        advancePackages: num(value.advancePackages),
        expiredUnused: num(value.expiredUnused),
        salesList: (Array.isArray(value.salesList) ? value.salesList : []).map((item) => {
            const row = item as Record<string, unknown>;
            return {
                id: str(row.id),
                soldAt: str(row.soldAt),
                clientName: strOrNull(row.clientName),
                planName: strOrNull(row.planName),
                salePrice: num(row.salePrice),
                paymentMethod: str(row.paymentMethod) || 'cash',
                soldByName: strOrNull(row.soldByName),
            };
        }),
        uses: (Array.isArray(value.uses) ? value.uses : []).map((item) => {
            const row = item as Record<string, unknown>;
            return {
                id: str(row.id),
                usedAt: str(row.usedAt),
                clientName: strOrNull(row.clientName),
                planName: strOrNull(row.planName),
                visitAmount: row.visitAmount == null ? null : num(row.visitAmount),
                prepaid: row.prepaid === true,
                revertedAt: strOrNull(row.revertedAt),
                revertReason: strOrNull(row.revertReason),
                revertedByName: strOrNull(row.revertedByName),
            };
        }),
    };
}

/** Nothing sold, used or left in the period. */
export function isPackagesFinanceEmpty(report: PackagesFinance): boolean {
    return report.sales.count === 0 && report.uses.length === 0 && report.advanceRemaining === 0 && report.expiredUnused === 0;
}

export async function fetchPackagesFinance(range: { dateFrom: string; dateTo: string }, branchId: string): Promise<PackagesFinance> {
    const branch = branchId && branchId !== 'all' ? `&branchId=${encodeURIComponent(branchId)}` : '';
    const response = await apiRequest<Envelope<unknown>>(
        `/api/dashboard/finance/packages?dateFrom=${encodeURIComponent(range.dateFrom)}&dateTo=${encodeURIComponent(range.dateTo)}${branch}`,
    );
    if (!response?.ok) throw new Error(response?.message || 'Package report request failed');
    return parsePackagesFinance(response.data);
}

/** The reason of a revert after trimming: 3–500 characters (the server's rule). */
export function isValidRevertReason(reason: string): boolean {
    const trimmed = reason.trim();
    return trimmed.length >= 3 && trimmed.length <= 500;
}

/**
 * Returns a wrongly debited visit to its package. A visit already counted in a closed shift is
 * refused with 400 and the server's message (in the app language), which the caller shows as is.
 */
export async function revertPackageUse(useId: string, reason: string): Promise<void> {
    const response = await apiRequest<Envelope<unknown>>(`/api/dashboard/visit-packages/uses/${encodeURIComponent(useId)}/revert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason.trim() }),
    });
    if (!response?.ok) throw new Error(response?.message || 'Revert failed');
}
