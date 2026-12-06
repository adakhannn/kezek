import * as Crypto from 'expo-crypto';
import { fromZonedTime } from 'date-fns-tz';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import type { Translate } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { STAFF_ID_HEADER } from '../../../lib/staffSelectionStorage';
import { todayInTz } from '../opsKit/dates';
import type { FinancePeriod } from './financeData';

/*
 * Payouts to masters (docs/FINANCE_RULES.md «Выплаты мастерам», wave 2b): an append-only ledger of
 * payouts, advances and corrections. «Начислено» = the master's share + tips of the closed shifts of
 * the period, «Выплачено» = the records of the period, «К выплате» = totals.outstanding (everything
 * accrued minus everything paid up to the end of the period). The server sums; nothing is recomputed.
 *   GET  /api/staff/payouts                      (the master, own card)
 *   GET  /api/dashboard/staff/[id]/payouts        (managers)
 *   POST /api/dashboard/staff/[id]/payouts        (managers, Idempotency-Key)
 *   GET  /api/dashboard/finance/payouts           (managers, every master)
 */

export type PayoutKind = 'payout' | 'advance' | 'correction';
export type PayoutMethod = 'cash' | 'card' | 'transfer';
export const PAYOUT_KINDS: readonly PayoutKind[] = ['payout', 'advance', 'correction'];

export type StaffPayout = {
    id: string;
    staffId: string;
    branchId: string | null;
    kind: PayoutKind;
    amount: number;
    method: PayoutMethod;
    reason: string | null;
    paidAt: string;
    createdByName: string | null;
    createdAt: string;
};

export type PayoutTotals = {
    masterShare: number;
    tips: number;
    accrued: number;
    paid: number;
    toPay: number;
    outstanding: number;
    closedShifts: number;
    openShifts: number;
};

export type StaffPayoutsReport = {
    staffId: string;
    dateFrom: string;
    dateTo: string;
    totals: PayoutTotals;
    payouts: StaffPayout[];
};

export type BusinessPayoutRow = {
    staffId: string;
    staffName: string;
    isActive: boolean;
    accrued: number;
    paid: number;
    outstanding: number;
    openShifts: number;
};

/** Query keys of payouts; every key starts with the business, so a new record refreshes them all. */
export const payoutQueryKeys = {
    business: (bizId: string) => ['manage-payouts', bizId] as const,
    staff: (bizId: string, staffId: string, dateFrom: string, dateTo: string) => ['manage-payouts', bizId, 'staff', staffId, dateFrom, dateTo] as const,
    all: (bizId: string, dateFrom: string, dateTo: string, branchId: string) => ['manage-payouts', bizId, 'all', dateFrom, dateTo, branchId] as const,
};

type Envelope<T> = { ok?: boolean; data?: T; message?: string; error?: string };

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0);
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const KINDS = new Set<string>(PAYOUT_KINDS);
const METHODS = new Set<string>(['cash', 'card', 'transfer']);

/** The first and the last day of the period around a day anchor (the website's financePeriodRange). */
export function financePeriodRange(period: FinancePeriod, anchor: string): { dateFrom: string; dateTo: string } {
    const day = anchor.slice(0, 10);
    if (period === 'day') return { dateFrom: day, dateTo: day };
    const [year, month = '01'] = day.split('-');
    if (period === 'month') {
        const lastDay = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
        return { dateFrom: `${year}-${month}-01`, dateTo: `${year}-${month}-${String(lastDay).padStart(2, '0')}` };
    }
    return { dateFrom: `${year}-01-01`, dateTo: `${year}-12-31` };
}

function parsePayout(row: Record<string, unknown>): StaffPayout {
    return {
        id: text(row.id),
        staffId: text(row.staffId),
        branchId: typeof row.branchId === 'string' ? row.branchId : null,
        kind: KINDS.has(text(row.kind)) ? (row.kind as PayoutKind) : 'payout',
        amount: num(row.amount),
        method: METHODS.has(text(row.method)) ? (row.method as PayoutMethod) : 'cash',
        reason: typeof row.reason === 'string' && row.reason.trim() ? row.reason : null,
        paidAt: text(row.paidAt),
        createdByName: typeof row.createdByName === 'string' && row.createdByName.trim() ? row.createdByName : null,
        createdAt: text(row.createdAt),
    };
}

/** The answer of both staff payout reads; an answer without totals is an error, not zeros. */
export function parseStaffPayoutsReport(data: unknown): StaffPayoutsReport {
    const value = (data ?? {}) as Record<string, unknown>;
    const totals = value.totals as Record<string, unknown> | undefined;
    if (!totals || typeof totals !== 'object') throw new Error('Payouts response without totals');
    return {
        staffId: text(value.staffId),
        dateFrom: text(value.dateFrom),
        dateTo: text(value.dateTo),
        totals: {
            masterShare: num(totals.masterShare),
            tips: num(totals.tips),
            accrued: num(totals.accrued),
            paid: num(totals.paid),
            toPay: num(totals.toPay),
            outstanding: num(totals.outstanding),
            closedShifts: num(totals.closedShifts),
            openShifts: num(totals.openShifts),
        },
        payouts: Array.isArray(value.payouts) ? value.payouts.map((row) => parsePayout(row as Record<string, unknown>)) : [],
    };
}

const rangeQuery = (range: { dateFrom: string; dateTo: string }) =>
    `dateFrom=${encodeURIComponent(range.dateFrom)}&dateTo=${encodeURIComponent(range.dateTo)}`;

/** The signed-in master's own payouts; the staff card header picks the business's card. */
export async function fetchMyPayouts(staffId: string, range: { dateFrom: string; dateTo: string }): Promise<StaffPayoutsReport> {
    const response = await apiRequest<Envelope<unknown>>(`/api/staff/payouts?${rangeQuery(range)}`, {
        headers: { [STAFF_ID_HEADER]: staffId },
    });
    if (!response?.ok) throw new Error(response?.message || 'Payouts request failed');
    return parseStaffPayoutsReport(response.data);
}

/** One master's payouts for a manager. */
export async function fetchStaffPayouts(staffId: string, range: { dateFrom: string; dateTo: string }): Promise<StaffPayoutsReport> {
    const response = await apiRequest<Envelope<unknown>>(`/api/dashboard/staff/${encodeURIComponent(staffId)}/payouts?${rangeQuery(range)}`);
    if (!response?.ok) throw new Error(response?.message || 'Payouts request failed');
    return parseStaffPayoutsReport(response.data);
}

/** Every master of the business for the period (one branch or all). */
export async function fetchBusinessPayouts(range: { dateFrom: string; dateTo: string }, branchId: string): Promise<BusinessPayoutRow[]> {
    const branch = branchId && branchId !== 'all' ? `&branchId=${encodeURIComponent(branchId)}` : '';
    const response = await apiRequest<Envelope<{ staff?: Record<string, unknown>[] }>>(`/api/dashboard/finance/payouts?${rangeQuery(range)}${branch}`);
    if (!response?.ok || !Array.isArray(response.data?.staff)) throw new Error(response?.message || 'Payouts response without staff');
    return response.data.staff.map((row) => ({
        staffId: text(row.staffId),
        staffName: text(row.staffName),
        isActive: row.isActive !== false,
        accrued: num(row.accrued),
        paid: num(row.paid),
        outstanding: num(row.outstanding),
        openShifts: num(row.openShifts),
    }));
}

export type PayoutForm = {
    kind: PayoutKind;
    amount: string;
    method: PayoutMethod;
    reason: string;
    /** The business day the money was handed over (YYYY-MM-DD). */
    date: string;
};

/** The amount typed in the form: a comma is the decimal mark, spaces are ignored; NaN when unreadable. */
export function parsePayoutAmount(value: string): number {
    const normalized = value.replace(/\s/g, '').replace(',', '.');
    // Whole som or tyiyn (two decimals at most), with a minus for a correction.
    return /^-?\d+(\.\d{1,2})?$/.test(normalized) ? Number(normalized) : Number.NaN;
}

/** The first problem of the form in the server's rules, or null when it can be sent. */
export function payoutFormError(form: PayoutForm, t: Translate): string | null {
    const amount = parsePayoutAmount(form.amount);
    if (
        !Number.isFinite(amount)
        || amount === 0
        || Math.abs(amount) > 100_000_000
        || (form.kind !== 'correction' && amount < 0)
    ) {
        return t('finance.payouts.amountInvalid');
    }
    if (form.kind === 'correction' && form.reason.trim().length < 3) return t('finance.payouts.reasonRequired');
    return null;
}

/**
 * The POST body. Today is sent without `paidAt` (the server takes "now"); an earlier day is sent as
 * noon of that business day, so it stays on that day in every report.
 */
export function payoutPayload(form: PayoutForm, timeZone: string | null | undefined, now: Date = new Date()) {
    const reason = form.reason.trim();
    const today = todayInTz(timeZone, now);
    return {
        kind: form.kind,
        amount: parsePayoutAmount(form.amount),
        method: form.method,
        reason: reason || null,
        ...(form.date && form.date < today
            ? { paidAt: fromZonedTime(`${form.date}T12:00:00`, resolveBusinessTimeZone(timeZone)).toISOString() }
            : {}),
    };
}

/** A new Idempotency-Key (UUID) per payout attempt: a double tap or a retried request records it once. */
export function newPayoutKey(): string {
    return Crypto.randomUUID();
}

export async function recordStaffPayout(
    staffId: string,
    body: ReturnType<typeof payoutPayload>,
    idempotencyKey: string,
): Promise<void> {
    const response = await apiRequest<Envelope<unknown>>(`/api/dashboard/staff/${encodeURIComponent(staffId)}/payouts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(body),
    });
    if (!response?.ok) throw new Error(response?.message || 'Payout was not recorded');
}
