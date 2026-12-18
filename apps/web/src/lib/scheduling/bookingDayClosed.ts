/**
 * Whether the day of a booking is closed under it: its master is absent or its branch is closed, so the booking waits in
 * «Нужно решить» (docs/EXPLICIT_STAFF_SCHEDULES.md, «Закрыть день, с записями решить позже»). The client's booking page
 * then says «Салон уточняет время» instead of «Подтверждено», without the reason.
 */
import type { DbClient } from '@/lib/supabaseTypes';

/** booking_day_closed (service role). A database before 20261231280000 has no closed days: false. Other errors throw. */
export async function readBookingDayClosed(admin: DbClient, bookingId: string): Promise<boolean> {
    const { data, error } = await admin.rpc('booking_day_closed', { p_booking_id: bookingId });
    if (error?.code === 'PGRST202') return false;
    if (error) throw error;
    return data === true;
}

/** Only a confirmed visit that has not started yet waits for the salon's decision. */
export function canWaitForDecision(status: string, startAt: string | Date, now: Date = new Date()): boolean {
    return status === 'confirmed' && new Date(startAt).getTime() > now.getTime();
}
