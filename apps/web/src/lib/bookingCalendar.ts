import { receiptSalon } from '@/lib/bookingReceipt';
import { visitContacts } from '@/lib/businessContacts';
import { getServiceName } from '@/lib/i18nHelpers';
import { buildIcs } from '@/lib/ics';
import { notificationText, type NotificationLocale } from '@/lib/notifications/notificationText';

/** The phone's own calendar reminds this long before the visit (Google Calendar keeps the person's own setting). */
const REMINDER_MINUTES = 120;

type ReceiptRow = {
    id: string;
    status: string;
    start_at: string;
    end_at: string;
    staff_name: string | null;
    services: unknown;
};

/** Only a visit that is still going to happen has a place in a calendar. */
export const fitsCalendar = (status: string): boolean => status === 'hold' || status === 'confirmed';

/**
 * The visit for a calendar app, from what the public receipt (booking_receipt_public) tells anyone with the link: the
 * services and the salon, the master, the address, the phone and the booking page. The client is not named. The UID is the
 * one of the e-mail attachments, so a client who has both gets one event.
 */
export function bookingCalendarIcs(row: ReceiptRow, { locale, origin, stampISO }: { locale: NotificationLocale; origin: string; stampISO?: string }): string {
    const salon = receiptSalon(row);
    const branch = salon?.branch ?? null;
    const { phone } = visitContacts(salon, branch);
    const services = (Array.isArray(row.services) ? row.services : [])
        .map((service) => getServiceName(service, locale)?.trim())
        .filter(Boolean)
        .join(', ');
    return buildIcs({
        id: row.id,
        summary: [services, salon?.name?.trim()].filter(Boolean).join(' — ') || 'Kelchi',
        description: [
            row.staff_name?.trim() ? `${notificationText(locale, 'server.notifications.master')}: ${row.staff_name.trim()}` : null,
            phone ? `${notificationText(locale, 'server.notifications.clientPhone')}: ${phone}` : null,
            notificationText(locale, 'server.notifications.calendarNote'),
        ].filter(Boolean).join('\n'),
        location: branch?.address?.trim() || branch?.name?.trim() || '',
        startISO: row.start_at,
        endISO: row.end_at,
        url: `${origin}/booking/${row.id}`,
        status: row.status === 'hold' ? 'TENTATIVE' : 'CONFIRMED',
        reminderMinutes: REMINDER_MINUTES,
        stampISO,
    });
}
