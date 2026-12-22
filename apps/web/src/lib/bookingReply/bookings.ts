import { bookingButtonData } from './buttons';
import { bookingReplyText } from './messages';

import type { ChatButton } from '@/lib/bookingChat/channel';
import type { BookingOwner } from '@/lib/bookingChat/handler';
import { formatLocalizedDate } from '@/lib/kyDateFormat';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import type { DbClient } from '@/lib/supabaseTypes';

/** The client's own booking as the messenger shows and changes it. */
export type ReplyBooking = {
    id: string; status: string; source: string | null; start_at: string; end_at: string;
    biz_id: string; branch_id: string; staff_id: string;
    service: { name_ru: string | null; name_ky: string | null; name_en: string | null } | null;
    booking_services: Array<{ order_index: number | null; service: ReplyBooking['service'] }> | null;
    staff: { full_name: string | null } | null;
    biz: { name: string | null; tz: string | null; slug: string | null; phones: string[] | null; contact_phone?: string | null } | null;
    branch?: { contact_phone: string | null; inherit_business_contacts: boolean | null } | null;
};

const COLUMNS = 'id,status,source,start_at,end_at,biz_id,branch_id,staff_id,'
    + 'service:services!bookings_service_id_fkey(name_ru,name_ky,name_en),booking_services(order_index,service:services(name_ru,name_ky,name_en)),'
    + 'staff:staff!bookings_staff_id_fkey(full_name),biz:businesses!bookings_biz_id_fkey(name,tz,slug,phones,contact_phone),'
    + 'branch:branches!bookings_branch_id_fkey(contact_phone,inherit_business_contacts)';
const LISTED = 5;

/** The bookings a sender without an account made in the bot's chat (finished drafts are kept for 30 days). */
async function guestBookingIds(admin: Pick<DbClient, 'from'>, guestHash: string): Promise<string[]> {
    const { data, error } = await admin.from('whatsapp_assistant_drafts').select('booking_id')
        .eq('phone_hash', guestHash).eq('status', 'confirmed').order('created_at', { ascending: false }).limit(50);
    if (error) throw new Error('booking_reply_read_failed');
    return (data ?? []).flatMap((item) => (item.booking_id ? [item.booking_id] : []));
}

/** One booking of this person, or null: somebody else's booking is never told from a missing one. */
export async function readOwnBooking(admin: Pick<DbClient, 'from'>, owner: BookingOwner, bookingId: string): Promise<ReplyBooking | null> {
    if ('guestHash' in owner && !(await guestBookingIds(admin, owner.guestHash)).includes(bookingId)) return null;
    const query = admin.from('bookings').select(COLUMNS).eq('id', bookingId);
    const { data, error } = await ('accountId' in owner ? query.eq('client_id', owner.accountId) : query.is('client_id', null)).maybeSingle();
    if (error) throw new Error('booking_reply_read_failed');
    return data as unknown as ReplyBooking | null;
}

/** The person's next bookings, of one business or of all. */
export async function readOwnUpcoming(admin: Pick<DbClient, 'from'>, owner: BookingOwner, bizId: string | null, now: number): Promise<ReplyBooking[]> {
    const ids = 'guestHash' in owner ? await guestBookingIds(admin, owner.guestHash) : null;
    if (ids?.length === 0) return [];
    const all = admin.from('bookings').select(COLUMNS);
    let query = ('accountId' in owner ? all.eq('client_id', owner.accountId) : all.in('id', ids ?? []).is('client_id', null)).in('status', ['hold', 'confirmed']).gt('start_at', new Date(now).toISOString());
    if (bizId) query = query.eq('biz_id', bizId);
    const { data, error } = await query.order('start_at', { ascending: true }).limit(LISTED);
    if (error) throw new Error('booking_reply_read_failed');
    return (data ?? []) as unknown as ReplyBooking[];
}

export const zoneOf = (booking: ReplyBooking) => booking.biz?.tz || 'Asia/Bishkek';
/** A ticket of the live queue moves with its queue, a pending booking not at all (reschedule_booking_request). */
export const canMove = (booking: { status: string; source?: string | null }) => booking.status === 'confirmed' && booking.source !== 'walk_in';

const clock = (iso: string, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

/** «ср, 23 дек., 10:00» in the time zone of the business. */
export function startText(startAt: string, tz: string, locale: ReportsLocale): string {
    return `${formatLocalizedDate(new Date(startAt), locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz }, 'en-GB')}, ${clock(startAt, tz)}`;
}

const line = (value: string | null | undefined) => (value ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);

export function describeBooking(booking: ReplyBooking, locale: ReportsLocale): string {
    const named = [...(booking.booking_services ?? [])].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0)).map((item) => item.service);
    const services = (named.length > 0 ? named : [booking.service])
        .map((service) => line((locale === 'ky' && service?.name_ky) || (locale === 'en' && service?.name_en) || service?.name_ru)).filter(Boolean);
    return [
        line(booking.biz?.name), services.join(', ').slice(0, 300), startText(booking.start_at, zoneOf(booking), locale),
        booking.staff?.full_name ? bookingReplyText(locale, 'master', { name: line(booking.staff.full_name) }) : '',
    ].filter(Boolean).join('\n');
}

/** Buttons of a list of bookings; with several of them each button names the time. */
export function bookingRows(bookings: ReplyBooking[], locale: ReportsLocale): ChatButton[][] {
    const one = bookings.length === 1;
    return bookings.flatMap((booking) => {
        const when = startText(booking.start_at, zoneOf(booking), locale);
        return [
            ...(canMove(booking) ? [[{ title: bookingReplyText(locale, one ? 'button.move' : 'button.moveOne', { when }), data: bookingButtonData('m', booking.id, null, locale) }]] : []),
            [{ title: bookingReplyText(locale, one ? 'button.cancel' : 'button.cancelOne', { when }), data: bookingButtonData('c', booking.id, null, locale) }],
        ];
    });
}

export function bookingListText(bookings: ReplyBooking[], locale: ReportsLocale): string {
    return [bookingReplyText(locale, bookings.length === 1 ? 'list' : 'listMany'), ...bookings.map((booking) => describeBooking(booking, locale))].join('\n\n');
}
