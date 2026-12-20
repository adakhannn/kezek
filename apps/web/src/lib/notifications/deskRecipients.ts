import type { SupabaseClient } from '@supabase/supabase-js';

import type { BookingDetails } from './messageBuilders';

import { listBusinessManagerUserIds } from '@/lib/businessManagerAccess';

/** The same message for an administrator of the salon (docs/ADMINISTRATOR.md): no number, no e-mail and no prices. */
function deskDetails(details: BookingDetails): BookingDetails {
    return {
        ...details, clientPhone: null, clientEmail: null,
        booking: { ...details.booking, client_phone: null, client_email: null },
        service: details.service && { ...details.service, price_from: null, price_to: null },
    };
}

/**
 * What each of the managers' side reads. The database names the recipients, administrators of the branch among them; whoever does
 * not manage the business gets the short version. A failed read throws and the event is tried again: guessing would send a number.
 */
export async function teamDetailsFor(admin: SupabaseClient, details: BookingDetails, userIds: ReadonlyArray<string>): Promise<(userId: string) => { details: BookingDetails; access: 'manager' | 'desk' }> {
    const ownerId = details.biz?.owner_id ?? null;
    if (!details.biz?.id || userIds.every((id) => id === ownerId)) return () => ({ details, access: 'manager' });
    const managers = new Set(await listBusinessManagerUserIds(admin, details.biz.id, ownerId));
    const desk = deskDetails(details);
    return (userId) => managers.has(userId) ? { details, access: 'manager' } : { details: desk, access: 'desk' };
}
