import { randomUUID } from 'node:crypto';

import { isShiftDurationWithinDay } from '@core-domain/finance/guarantee';
import type { SupabaseClient } from '@supabase/supabase-js';

import { logError } from '@/lib/log';
import { autoShiftCloseTime, validateCloseSnapshot, type ShiftCloseSnapshot } from '@/lib/staffShift/closeSnapshot';
import { closeStaffShiftUseCase } from '@/lib/staffShift/closeUseCase';
import { commitShiftClose } from '@/lib/staffShift/financeCommand';
import { isShiftPricingChanged, resaveShiftLedger } from '@/lib/staffShift/refreshShiftPrices';
import { deadlineFinanceClient } from '@/lib/staffShift/rpcDeadline';
import { savedShiftLedgerItems } from '@/lib/staffShift/savedLedger';

type Client = Pick<SupabaseClient, 'rpc'>;
type Summary = { closed: number; total: number; attempted: number; pending: number; hasMore: boolean; errors: string[] };
type Result =
    | { ok: true; data: Summary & { ok: true; message: string } }
    | { ok: false; status: 500; error: 'internal'; message: string; details?: Summary };
export const CLOSE_SHIFTS_BATCH_SIZE = 25;
export const CLOSE_SHIFTS_BUDGET_MS = 45_000;
/** Longest wait for one RPC inside the run (deadlineFinanceClient); the close command is the heaviest. */
export const CLOSE_SHIFTS_RPC_MAX_MS = 10_000;
/**
 * Transport deadline of the service client: a backstop above CLOSE_SHIFTS_RPC_MAX_MS, so the run's own
 * per-call deadline (with its outcome_unconfirmed message) always fires first and a normal close is never
 * cut short; it only ends a request the per-call abort could not reach. 45 s budget + this stays under
 * the route's maxDuration of 60 s.
 */
export const CLOSE_SHIFTS_REQUEST_TIMEOUT_MS = 12_000;

export async function runCloseShiftsCron({ supabase, now = new Date(), clock = Date.now }: {
    supabase: Client; now?: Date; clock?: () => number;
}): Promise<Result> {
    const started = clock();
    const deadline = Date.now() + CLOSE_SHIFTS_BUDGET_MS;
    const bounded = deadlineFinanceClient(supabase, deadline, CLOSE_SHIFTS_RPC_MAX_MS);
    const claimToken = randomUUID();
    const { data, error } = await bounded.rpc('claim_overdue_staff_shifts', {
        p_claim_token: claimToken, p_limit: CLOSE_SHIFTS_BATCH_SIZE, p_now: now.toISOString(),
    });
    const batch = data as { rows?: ShiftCloseSnapshot[]; hasMore?: boolean; configurationErrors?: string[] } | null;
    if (error || !batch || !Array.isArray(batch.rows) || batch.rows.length > CLOSE_SHIFTS_BATCH_SIZE || typeof batch.hasMore !== 'boolean') {
        logError('CloseShiftsCron', 'Failed to claim overdue shifts', error);
        return { ok: false, status: 500, error: 'internal', message: 'Failed to read complete overdue shift batch' };
    }
    const rows: ShiftCloseSnapshot[] = batch.rows;
    const summary: Summary = { closed: 0, total: rows.length, attempted: 0, pending: 0, hasMore: batch.hasMore, errors: Array.isArray(batch.configurationErrors) ? batch.configurationErrors.map(String) : [] };
    for (const row of rows) {
        if (clock() - started >= CLOSE_SHIFTS_BUDGET_MS) break;
        summary.attempted += 1;
        try {
            const snapshot = validateCloseSnapshot(row);
            await closeSingleShift(bounded, snapshot, now);
            summary.closed += 1;
        } catch (error) {
            const message = String(row?.shift?.id ?? 'invalid_snapshot') + ': ' + (error instanceof Error ? error.message : 'close_failed');
            summary.errors.push(message);
            logError('CloseShiftsCron', 'Overdue shift closure unconfirmed', { shiftId: row?.shift?.id, error: message });
        }
    }
    const untouched = rows.slice(summary.attempted).map(row => row.shift.id);
    summary.pending = untouched.length;
    summary.hasMore ||= summary.pending > 0;
    if (untouched.length) {
        const { error: releaseError } = await deadlineFinanceClient(supabase, deadline, 3_000).rpc('release_staff_shift_claims', { p_claim_token: claimToken, p_shift_ids: untouched });
        if (releaseError) summary.errors.push('claim_release_failed: ' + releaseError.message);
    }
    if (summary.errors.length) return { ok: false, status: 500, error: 'internal', message: 'Some overdue shifts require retry or review', details: summary };
    return { ok: true, data: { ok: true, message: 'Closed ' + summary.closed + ' of ' + summary.total + ' claimed shifts', ...summary } };
}

async function closeSingleShift(supabase: ReturnType<typeof deadlineFinanceClient>, snapshot: ShiftCloseSnapshot, now: Date): Promise<void> {
    const { error } = await attemptClose(supabase, snapshot, now);
    if (!error) return;
    // A package visit or promotion changed between the master's last save and the close
    // (SHIFT_PRICING_CHANGED, 20261215090000). Saving the same ledger again refreshes the prices; the
    // cron does it as the business owner (the snapshot's ownerId), then retries the close once.
    if (!isShiftPricingChanged(error)) throw closeError(error);
    const refreshed = await refreshShiftPrices(supabase, snapshot);
    const retry = await attemptClose(supabase, refreshed, now);
    if (retry.error) throw closeError(retry.error, 'after_price_refresh');
}

function closeError(error: { code?: string; message?: string }, stage?: string) {
    return new Error((stage ? stage + ': ' : '') + (error.code ?? 'database_error') + ': ' + (error.message ?? 'atomic_close_failed'));
}

async function attemptClose(supabase: ReturnType<typeof deadlineFinanceClient>, snapshot: ShiftCloseSnapshot, now: Date) {
    const { shift, staff, items } = snapshot;
    const closedAt = autoShiftCloseTime(snapshot, now);
    const decision = closeStaffShiftUseCase({ now: closedAt,
        staff: { percentMaster: staff.percent_master, percentSalon: staff.percent_salon, hourlyRate: staff.hourly_rate },
        shift, items: savedShiftLedgerItems(items),
    });
    if (decision.kind !== 'ok') throw new Error('shift_not_open');
    if (!isShiftDurationWithinDay(decision.hoursWorked, snapshot.dayHours)) throw new Error('needs_review: shift hours outside local financial day');
    // SQL close checks empty-ledger bookings, totals, revision and staff settings in
    // the same transaction as attendance and finance writes. No separate capped read.
    const { data: result, error } = await commitShiftClose({
        client: supabase, shiftId: shift.id, actorId: null, revision: shift.ledger_revision,
        staff, financials: decision.financials, hoursWorked: decision.hoursWorked, closedAt: closedAt.toISOString(),
    });
    if (error) return { error };
    if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true) throw new Error('atomic_close_unconfirmed');
    return { error: null };
}

/** Re-save the saved ledger unchanged (prices are recomputed by the save) and read the new snapshot. */
async function refreshShiftPrices(supabase: ReturnType<typeof deadlineFinanceClient>, snapshot: ShiftCloseSnapshot): Promise<ShiftCloseSnapshot> {
    const { shift } = snapshot;
    if (!snapshot.ownerId) throw new Error('needs_review: pricing changed and the business has no owner to re-save as');
    const { error } = await resaveShiftLedger(supabase, snapshot, snapshot.ownerId);
    if (error) throw closeError(error, 'price_refresh');
    const { data, error: readError } = await supabase.rpc('read_staff_shift_close_snapshot', {
        p_biz_id: shift.biz_id, p_staff_id: shift.staff_id, p_shift_id: shift.id,
    });
    if (readError) throw closeError(readError, 'price_refresh_read');
    return validateCloseSnapshot(data);
}
