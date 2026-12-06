import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { logError } from '@/lib/log';
import type { ShiftCloseSnapshot } from '@/lib/staffShift/closeSnapshot';
import type { FinanceCommandClient } from '@/lib/staffShift/financeCommand';

/**
 * The close refused because a package visit or promotion changed between the last save and the close
 * (SHIFT_PRICING_CHANGED, 20261215090000).
 */
export function isShiftPricingChanged(error: { message?: string } | null | undefined): boolean {
    return String(error?.message ?? '').includes('SHIFT_PRICING_CHANGED');
}

/**
 * Saves the saved ledger again, unchanged: the save recomputes every booking price (one preview per save,
 * 20261220090000), so the next close sees the prices it will charge. The actor must be allowed to save the
 * shift (the master, a manager or, for the cron, the business owner).
 */
export function resaveShiftLedger(
    client: FinanceCommandClient,
    snapshot: Pick<ShiftCloseSnapshot, 'shift' | 'items'>,
    actorId: string,
) {
    const { shift, items } = snapshot;
    return client.rpc('save_staff_shift_command', {
        p_staff_id: shift.staff_id, p_biz_id: shift.biz_id, p_shift_date: shift.shift_date,
        p_items: items.map((row) => ({
            id: row.id, clientName: row.client_name ?? null, serviceName: row.service_name ?? null,
            serviceAmount: Number(row.service_amount ?? 0), consumablesAmount: Number(row.consumables_amount ?? 0),
            tipAmount: Number(row.tip_amount ?? 0), paymentMethod: row.payment_method ?? 'cash', bookingId: row.booking_id,
        })),
        p_actor_id: actorId, p_allow_create: false,
        p_expected_revision: shift.ledger_revision, p_expected_shift_id: shift.id,
    });
}

/**
 * A manual close refused with SHIFT_PRICING_CHANGED: the ledger is saved again at once, so the master's
 * screen shows the price the close will charge after a reload, and the master gets a clear 409 instead of
 * the generic «Смена изменилась» (FINANCE_RULES «Закрытие смены»). A failed re-save is logged; the answer
 * is the same, the next save recomputes the prices anyway.
 */
export async function refreshPricesAfterRefusedClose(
    client: FinanceCommandClient,
    snapshot: Pick<ShiftCloseSnapshot, 'shift' | 'items'>,
    actorId: string,
    scope: string,
) {
    const { error } = await resaveShiftLedger(client, snapshot, actorId);
    if (error) logError(scope, 'Price refresh after SHIFT_PRICING_CHANGED failed', error);
    return {
        ok: false as const, statusCode: 409, errorType: 'validation' as const,
        message: serverStaffRu['server.staff.shiftPricingChanged'],
    };
}
