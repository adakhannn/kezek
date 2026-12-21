import type { SupabaseClient } from '@supabase/supabase-js';

import { teamDetailsFor } from './deskRecipients';
import type { PreparedDelivery } from './outboxTypes';
import { planTeamDeliveries } from './teamDeliveries';
import type { BookingDetails, BookingRow, CancelRequestEventType } from './types';
import { first } from './utils';

import { getEmailFrom, getSiteOrigin, getTimezone } from '@/lib/env';

type Notice = { staff_name: string | null; reason_code: string | null; reason_text: string | null; recipients: string[] };

async function readNotice(admin: SupabaseClient, eventId: string): Promise<Notice | null> {
    const { data, error } = await admin.rpc('booking_cancel_request_notice', { p_event_id: eventId });
    if (error) throw new Error('CANCEL_REQUEST_NOTICE_READ_FAILED');
    const row = data as Partial<Notice> | null;
    return row && Array.isArray(row.recipients) ? { staff_name: row.staff_name ?? null, reason_code: row.reason_code ?? null, reason_text: row.reason_text ?? null, recipients: row.recipients } : null;
}

/**
 * The deliveries of «Мастер не сможет принять» (to the owner, admins, managers and the branch's admins) and of the
 * answer «Запись остаётся» (to the master); docs/BOOKING_CANCELLATION.md. One message per person, through the first
 * channel that reaches them: the app, else Telegram, else e-mail. When a request reaches nobody that way it goes to the
 * business's own notification addresses. Never to the client. Empty: the request was settled meanwhile, or nobody to tell.
 */
export async function planCancelRequest(admin: SupabaseClient, booking: BookingRow, type: CancelRequestEventType, eventId: string): Promise<PreparedDelivery[]> {
    const notice = await readNotice(admin, eventId);
    if (!notice) return [];
    const biz = first(booking.biz);
    const details: BookingDetails = {
        booking, biz, staff: first(booking.staff), service: first(booking.services), branch: first(booking.branches),
        clientName: booking.client_name, clientEmail: null, clientPhone: booking.client_phone,
        timezone: biz?.tz || getTimezone(), origin: getSiteOrigin(), cancelRequest: notice,
    };
    const ownerId = biz?.owner_id ?? null;
    // The answer goes to the master, who serves this client; the request also to administrators of the branch.
    const detailsFor = type === 'cancel_request_declined' ? () => ({ details, access: 'staff' as const }) : await teamDetailsFor(admin, details, notice.recipients);
    const planned = await planTeamDeliveries(admin, notice.recipients.map((userId) => ({
        userId, ...detailsFor(userId), role: type === 'cancel_request_declined' ? 'staff' as const : userId === ownerId ? 'owner' as const : 'administrator' as const,
    })), type, {
        from: getEmailFrom().trim(), bookingId: booking.id, ownerId,
        ...(type === 'cancel_request' ? { fallback: { emails: biz?.email_notify_to ?? null, details } } : {}),
    });
    return planned.slice(0, 200);
}
