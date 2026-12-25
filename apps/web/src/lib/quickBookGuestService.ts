import type { BookingRequestIdentity } from '@/lib/bookingRequestHttp';
import { createConfirmedBooking, type BookingRequestSupabasePort } from '@/lib/bookingRequestService';
import type { ServerLocale } from '@/lib/serverMessages';

export type QuickBookGuestInput = {
    biz_id: string;
    branch_id: string;
    service_id: string;
    services?: { service_id: string; duration_min: number; order_index?: number }[];
    staff_id: string;
    /** «Любой мастер»: staff_id is the one shown for this time. */
    any_staff?: boolean;
    start_at: string;
    client_name: string;
    client_phone: string;
    client_email?: string | null;
    /** What the guest asks for with this visit (bookings.client_note). */
    client_note?: string;
    /** The language the guest booked in (B-005), null = not known. Stored as bookings.client_locale (20261231260000). */
    client_locale?: ServerLocale | null;
};
export type QuickBookGuestSupabasePort = BookingRequestSupabasePort;

export async function runQuickBookGuest(
    deps: { admin: QuickBookGuestSupabasePort; identity: BookingRequestIdentity },
    input: QuickBookGuestInput,
) {
    return createConfirmedBooking(deps.admin, deps.identity, input, null);
}
