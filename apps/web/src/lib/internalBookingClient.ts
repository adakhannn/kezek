import { acknowledgeBookingRequest, getBookingRequestHeaders } from '@/lib/bookingRequestClient';
import type { InternalBookingInput } from '@/lib/internalBookingSchema';
import { pagesChanged } from '@/lib/pagesChanged';
import { supabase } from '@/lib/supabaseClient';

type Translate = (key: string, fallback: string) => string;
/** Without the UI translator the Russian fallback stays (FE-10). */
const keepRussian: Translate = (_key, fallback) => fallback;

export async function postInternalBooking(input: InternalBookingInput, t: Translate = keepRussian): Promise<string> {
    const { data, error } = await supabase.auth.getSession();
    if (error || !data.session) throw new Error(t('bookings.internal.signInRequired', 'Войдите в аккаунт для создания записи'));
    // Session identity only namespaces browser storage. The server revalidates
    // the bearer and derives the actor; it never trusts this local user object.
    const identityInput = { kind: 'internal', actor: data.session.user.id, payload: input };
    const identity = await getBookingRequestHeaders(identityInput, false);
    const response = await fetch('/api/bookings/internal', { method: 'POST', headers: {
        'content-type': 'application/json', Authorization: `Bearer ${data.session.access_token}`, ...identity,
    }, body: JSON.stringify(input) });
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.ok !== true || body?.data?.confirmed !== true || typeof body?.data?.booking_id !== 'string') {
        throw new Error(typeof body?.message === 'string' ? body.message : t('bookings.internal.unconfirmed', 'Результат записи не подтверждён. Повторите ту же запись.'));
    }
    try { await acknowledgeBookingRequest(identityInput, false, identity); } catch { /* A retained key safely replays the receipt. */ }
    pagesChanged();
    return body.data.booking_id;
}
