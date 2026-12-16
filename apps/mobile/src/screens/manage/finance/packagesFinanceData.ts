import { apiRequest } from '../../../lib/api';
import { businessCommand } from '../assistant/assistantApi';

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
    /** Set once the sale was cancelled (D2); the sale stays in the period, the refund is in refundsList. */
    cancelledAt: string | null;
};

export type PackageUse = {
    id: string;
    /** The sold package the visit was debited from ('' from an older server). */
    packageId: string;
    /** The package was cancelled (when the server says so per use); a revert is refused then (PACKAGE_CANCELLED). */
    packageCancelled: boolean;
    usedAt: string;
    clientName: string | null;
    planName: string | null;
    visitAmount: number | null;
    prepaid: boolean;
    revertedAt: string | null;
    revertReason: string | null;
    revertedByName: string | null;
};

/** A package sale cancelled in the period (D2), by the cancel date: who, when, why, how much and how it was returned. */
export type PackageRefund = {
    /** The sold package. */
    id: string;
    cancelledAt: string;
    soldAt: string;
    clientName: string | null;
    planName: string | null;
    refundAmount: number;
    paymentMethod: string | null;
    reason: string | null;
    cancelledByName: string | null;
};

type MethodTotals = { count: number; total: number; cash: number; card: number; transfer: number };

export type PackagesFinance = {
    sales: MethodTotals;
    /** Refunds of the period (all zero from an older server); sales stay gross. */
    refunds: MethodTotals;
    refundsList: PackageRefund[];
    advanceRemaining: number;
    advancePackages: number;
    expiredUnused: number;
    salesList: PackageSale[];
    uses: PackageUse[];
};

function methodTotals(value: unknown): MethodTotals {
    const row = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
    return { count: num(row.count), total: num(row.total), cash: num(row.cash), card: num(row.card), transfer: num(row.transfer) };
}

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
        sales: methodTotals(sales),
        refunds: methodTotals(value.refunds),
        refundsList: (Array.isArray(value.refundsList) ? value.refundsList : []).map((item) => {
            const row = item as Record<string, unknown>;
            return {
                id: str(row.id),
                cancelledAt: str(row.cancelledAt),
                soldAt: str(row.soldAt),
                clientName: strOrNull(row.clientName),
                planName: strOrNull(row.planName),
                refundAmount: num(row.refundAmount),
                paymentMethod: strOrNull(row.paymentMethod),
                reason: strOrNull(row.reason),
                cancelledByName: strOrNull(row.cancelledByName),
            };
        }),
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
                cancelledAt: strOrNull(row.cancelledAt),
            };
        }),
        uses: (Array.isArray(value.uses) ? value.uses : []).map((item) => {
            const row = item as Record<string, unknown>;
            return {
                id: str(row.id),
                packageId: str(row.packageId),
                packageCancelled: row.packageCancelled === true || !!strOrNull(row.packageCancelledAt),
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

/** Nothing sold, refunded, used or left in the period. */
export function isPackagesFinanceEmpty(report: PackagesFinance): boolean {
    return report.sales.count === 0 && report.refunds.count === 0 && report.uses.length === 0 && report.advanceRemaining === 0 && report.expiredUnused === 0;
}

/**
 * The packages of the report known to be cancelled: the use's own flag, a cancelled sale of the period
 * and a refund of the period. A use of a package cancelled outside the period is only known from the
 * server's 409 PACKAGE_CANCELLED on revert.
 */
export function cancelledPackageIds(report: PackagesFinance): Set<string> {
    const ids = new Set<string>();
    for (const use of report.uses) if (use.packageCancelled && use.packageId) ids.add(use.packageId);
    for (const sale of report.salesList) if (sale.cancelledAt && sale.id) ids.add(sale.id);
    for (const refund of report.refundsList) if (refund.id) ids.add(refund.id);
    return ids;
}

/** «Отменить списание» is offered for a debited visit of a package that is not cancelled (S4). */
export function canRevertUse(use: PackageUse, cancelled: Set<string>): boolean {
    return !use.revertedAt && !use.packageCancelled && !(use.packageId && cancelled.has(use.packageId));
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
export async function revertPackageUse(bizId: string, useId: string, reason: string): Promise<void> {
    const response = await businessCommand<Envelope<unknown>>(bizId, `/api/dashboard/visit-packages/uses/${encodeURIComponent(useId)}/revert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason.trim() }),
    });
    if (!response?.ok) throw new Error(response?.message || 'Revert failed');
}
