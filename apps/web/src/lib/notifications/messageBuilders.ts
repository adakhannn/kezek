// apps/web/src/lib/notifications/messageBuilders.ts

import { cancellationParts, cancelRequestParts, type CancelRequestNotice, type CancellationParts, type MessageAudience } from './cancellationText';
import { moveParts, type MoveAudience } from './moveText';
import {
    formatNotificationDateTime,
    formatNotificationTime,
    notificationServiceName,
    notificationStatus,
    notificationText,
    notificationTitle,
    type NotificationLocale,
} from './notificationText';
import type { BookingRow, ServiceRow, StaffRow, BizRow, BranchRow, BookingMessageType } from './types';

import type { BookingCancellation, BookingMove } from '@/lib/bookingHistoryService';
import { visitContacts } from '@/lib/businessContacts';
import { escapeHtml } from '@/lib/htmlEscape';

export interface BookingDetails {
    booking: BookingRow;
    service: ServiceRow | null;
    staff: StaffRow | null;
    biz: BizRow | null;
    branch: BranchRow | null;
    clientName: string | null;
    clientPhone: string | null;
    clientEmail: string | null;
    origin: string;
    timezone: string;
    /** Who cancelled and why (type cancel only); absent or null when it was not recorded. */
    cancellation?: BookingCancellation | null;
    /** The master's «Не смогу принять» (types cancel_request, cancel_request_declined only). */
    cancelRequest?: CancelRequestNotice | null;
    /** The business moved the booking (type confirm of the moved booking only); `moveFor`: who of the team reads it. */
    move?: BookingMove | null;
    moveFor?: Exclude<MoveAudience, 'client'>;
}

/** What this event adds to the plain booking message: a cancellation, a master's request or a move by the business. */
export const extraParts = (details: BookingDetails, notifyType: BookingMessageType, locale: NotificationLocale, audience: MessageAudience): CancellationParts =>
    notifyType === 'cancel_request' || notifyType === 'cancel_request_declined'
        ? cancelRequestParts(details.cancelRequest, notifyType, locale)
        : notifyType === 'confirm' && details.move
            ? moveParts(details.move, details.timezone, locale, audience === 'client' ? 'client' : details.moveFor ?? 'manager')
            : cancellationParts(notifyType === 'cancel' ? details.cancellation : null, details.origin, locale, audience);

/** «Пожелание клиента» for the team, while the visit is ahead: not with a cancellation or a master's request. */
const clientNote = (details: BookingDetails, notifyType: BookingMessageType, audience: MessageAudience): string | null =>
    audience === 'team' && (notifyType === 'hold' || notifyType === 'confirm') ? details.booking.client_note?.trim() || null : null;

/** The values every message shows, in the recipient's language (FE-10). */
function commonParts(details: BookingDetails, notifyType: BookingMessageType, locale: NotificationLocale, audience: MessageAudience) {
    const { booking, service, staff, biz, origin, timezone } = details;
    const cancel = extraParts(details, notifyType, locale, audience);
    return {
        title: cancel.title ?? notificationTitle(notifyType, locale),
        cancel,
        note: clientNote(details, notifyType, audience),
        when: formatNotificationDateTime(booking.start_at, timezone, locale),
        svcName: notificationServiceName(service, locale),
        master: staff?.full_name ?? notificationText(locale, 'server.notifications.master'),
        bizName: biz?.name ?? notificationText(locale, 'server.notifications.business'),
        link: `${origin}/booking/${booking.id}`,
        statusText: notificationStatus(booking.status, locale),
        label: (key: Parameters<typeof notificationText>[1]) => notificationText(locale, key),
    };
}

/** The values of the e-mail versions. */
function emailParts(details: BookingDetails, notifyType: BookingMessageType, locale: NotificationLocale, audience: MessageAudience) {
    const { booking, service, staff, biz, branch, clientName, clientPhone, clientEmail, timezone } = details;
    const svcDuration = service?.duration_min ?? 0;
    const svcPriceFrom = service?.price_from;
    const svcPriceTo = service?.price_to;
    const priceText = svcPriceFrom && svcPriceTo
        ? (svcPriceFrom === svcPriceTo
            ? notificationText(locale, 'server.notifications.price', { amount: svcPriceFrom })
            : notificationText(locale, 'server.notifications.priceRange', { from: svcPriceFrom, to: svcPriceTo }))
        : svcPriceFrom ? notificationText(locale, 'server.notifications.price', { amount: svcPriceFrom }) : null;

    // Информация о клиенте
    const label = (key: Parameters<typeof notificationText>[1]) => notificationText(locale, key);
    const clientInfo = [];
    const visitor = booking.for_other ? booking.client_name?.trim() || null : null;
    const shownName = visitor ?? clientName;
    if (shownName) clientInfo.push(`${label('server.notifications.clientName')}: ${shownName}`);
    if (visitor && clientName) clientInfo.push(`${label('server.notifications.bookedBy')}: ${clientName}`);
    if (clientPhone) clientInfo.push(`${label('server.notifications.clientPhone')}: ${clientPhone}`);
    if (clientEmail && !booking.client_id) clientInfo.push(`Email: ${clientEmail}`); // Только для гостевых броней

    return {
        ...commonParts(details, notifyType, locale, audience),
        whenEnd: formatNotificationTime(booking.end_at, timezone),
        created: formatNotificationDateTime(booking.created_at, timezone, locale),
        svcDuration,
        durationText: notificationText(locale, 'server.notifications.durationMinutes', { minutes: svcDuration }),
        priceText,
        masterPhone: staff?.phone,
        bizAddress: biz?.address,
        bizPhones: visitContacts(biz, branch).phones,
        branchName: branch?.name,
        branchAddress: branch?.address,
        clientInfoText: clientInfo.length > 0 ? clientInfo.join(', ') : label('server.notifications.clientUnknown'),
    };
}

/**
 * Строит HTML версию письма
 */
export function buildEmailHtml(details: BookingDetails, notifyType: BookingMessageType, locale: NotificationLocale = 'ru', audience: MessageAudience = 'team'): string {
    const { booking, timezone } = details;
    // Names, contacts, addresses and titles come from clients, guests and businesses: every value
    // is escaped, or a guest name could put links or images into the e-mail (API-07).
    const e = escapeHtml;
    const {
        title, when, whenEnd, created, svcName, svcDuration, durationText, priceText, master, masterPhone,
        bizName, bizAddress, bizPhones, branchName, branchAddress, link, statusText, clientInfoText, label, cancel, note,
    } = emailParts(details, notifyType, locale, audience);
    const statusColor = booking.status === 'confirmed' || booking.status === 'paid' ? '#059669' : booking.status === 'cancelled' ? '#dc2626' : '#f59e0b';

    return `
      <div style="font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;line-height:1.6;color:#1f2937;">
        <h2 style="margin:0 0 16px 0;color:#111827;font-size:20px;">${e(title)}: ${e(bizName)}</h2>

        <div style="background:#f9fafb;padding:16px;border-radius:8px;margin-bottom:16px;">
          <h3 style="margin:0 0 12px 0;font-size:16px;color:#111827;">${e(label('server.notifications.detailsHeading'))}</h3>
          <p style="margin:0 0 8px 0;"><b>${e(label('server.notifications.bookingNumber'))}:</b> <code style="background:#e5e7eb;padding:2px 6px;border-radius:4px;font-size:12px;">${e(booking.id.slice(0, 8))}</code></p>
          <p style="margin:0 0 8px 0;"><b>${e(label('server.notifications.service'))}:</b> ${e(svcName)}${svcDuration ? ` (${e(durationText)})` : ''}${priceText ? ` — ${e(priceText)}` : ''}</p>
          <p style="margin:0 0 8px 0;"><b>${e(label('server.notifications.master'))}:</b> ${e(master)}${masterPhone ? ` (${e(masterPhone)})` : ''}</p>
          <p style="margin:0 0 8px 0;"><b>${e(label('server.notifications.time'))}:</b> ${e(when)} - ${e(whenEnd)} (${e(timezone)})</p>
          <p style="margin:0 0 8px 0;"><b>${e(label('server.notifications.status'))}:</b> <span style="color:${statusColor};font-weight:600;">${e(statusText)}</span></p>
          ${cancel.lines.map((line) => `<p style="margin:0 0 8px 0;">${line.label ? `<b>${e(line.label)}:</b> ` : ''}${e(line.text)}</p>`).join('')}
          ${branchName ? `<p style="margin:0 0 8px 0;"><b>${e(label('server.notifications.branch'))}:</b> ${e(branchName)}${branchAddress ? ` — ${e(branchAddress)}` : ''}</p>` : ''}
          ${!branchName && bizAddress ? `<p style="margin:0 0 8px 0;"><b>${e(label('server.notifications.address'))}:</b> ${e(bizAddress)}</p>` : ''}
          <p style="margin:0 0 0 0;"><b>${e(label('server.notifications.created'))}:</b> ${e(created)}</p>
        </div>

        <div style="background:#eff6ff;padding:16px;border-radius:8px;margin-bottom:16px;">
          <h3 style="margin:0 0 12px 0;font-size:16px;color:#111827;">${e(label('server.notifications.clientHeading'))}</h3>
          <p style="margin:0 0 0 0;">${e(clientInfoText)}</p>
          ${note ? `<p style="margin:8px 0 0 0;"><b>${e(label('server.notifications.clientNote'))}:</b> ${e(note)}</p>` : ''}
        </div>

        ${bizPhones.length > 0 ? `
        <div style="background:#f0fdf4;padding:16px;border-radius:8px;margin-bottom:16px;">
          <h3 style="margin:0 0 12px 0;font-size:16px;color:#111827;">${e(label('server.notifications.contacts'))}</h3>
          <p style="margin:0 0 0 0;"><b>${e(label('server.notifications.phones'))}:</b> ${bizPhones.map(p => `<a href="tel:${e(String(p).replace(/[^\d+]/g, ''))}" style="color:#2563eb;text-decoration:none;">${e(p)}</a>`).join(', ')}</p>
        </div>
        ` : ''}

        <div style="margin:16px 0;text-align:center;">
          <a href="${e(link)}" target="_blank" rel="noopener" style="display:inline-block;background:#2563eb;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:600;">${e(label('server.notifications.openBookingInSystem'))}</a>
        </div>
        ${cancel.bookAgainUrl ? `
        <div style="margin:16px 0;text-align:center;">
          <a href="${e(cancel.bookAgainUrl)}" target="_blank" rel="noopener" style="color:#2563eb;font-weight:600;">${e(label('server.notifications.bookAgain'))}</a>
        </div>
        ` : ''}

        <hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0" />
        <small style="color:#6b7280;font-size:12px;">${e(label('server.notifications.emailFooter'))}</small>
      </div>
    `.trim();
}

/**
 * Строит текстовую версию письма
 */
export function buildEmailText(details: BookingDetails, notifyType: BookingMessageType, locale: NotificationLocale = 'ru', audience: MessageAudience = 'team'): string {
    const { booking, timezone } = details;
    const {
        title, when, whenEnd, created, svcName, svcDuration, durationText, priceText, master, masterPhone,
        bizName, bizAddress, bizPhones, branchName, branchAddress, link, statusText, clientInfoText, label, cancel, note,
    } = emailParts(details, notifyType, locale, audience);

    return `${title}: ${bizName}\n\n` +
        `${label('server.notifications.detailsHeading')}:\n` +
        `${label('server.notifications.bookingNumber')}: ${booking.id.slice(0, 8)}\n` +
        `${label('server.notifications.service')}: ${svcName}${svcDuration ? ` (${durationText})` : ''}${priceText ? ` — ${priceText}` : ''}\n` +
        `${label('server.notifications.master')}: ${master}${masterPhone ? ` (${masterPhone})` : ''}\n` +
        `${label('server.notifications.time')}: ${when} - ${whenEnd} (${timezone})\n` +
        `${label('server.notifications.status')}: ${statusText}\n` +
        cancel.lines.map((line) => `${line.label ? `${line.label}: ` : ''}${line.text}\n`).join('') +
        `${branchName ? `${label('server.notifications.branch')}: ${branchName}${branchAddress ? ` — ${branchAddress}` : ''}\n` : ''}` +
        `${!branchName && bizAddress ? `${label('server.notifications.address')}: ${bizAddress}\n` : ''}` +
        `${label('server.notifications.created')}: ${created}\n\n` +
        `${label('server.notifications.clientHeading')}:\n` +
        `${clientInfoText}\n${note ? `${label('server.notifications.clientNote')}: ${note}\n` : ''}\n` +
        `${bizPhones.length > 0 ? `${label('server.notifications.contacts')}: ${bizPhones.join(', ')}\n\n` : ''}` +
        `${label('server.notifications.link')}: ${link}` +
        (cancel.bookAgainUrl ? `\n${label('server.notifications.bookAgain')}: ${cancel.bookAgainUrl}` : '');
}

// Meta rejects a template parameter with a line break, a tab or more than four consecutive spaces.
const templateParameter = (value: string) => value.replace(/\s+/g, ' ').trim().slice(0, 200) || '-';

/**
 * Body parameters of the booking WhatsApp templates (R25-07), in the order the approved templates
 * use: {{1}} business, {{2}} service, {{3}} master, {{4}} date and time in the business timezone,
 * {{5}} booking link. The same order for confirmed, cancelled and reminder templates
 * (docs/OWNER_SETUP.md).
 */
export function buildWhatsAppTemplateParameters(details: BookingDetails, notifyType: BookingMessageType, locale: NotificationLocale = 'ru'): string[] {
    const { when, svcName, master, bizName, link } = commonParts(details, notifyType, locale, 'client');
    return [bizName, svcName, master, when, link].map(templateParameter);
}

/**
 * Free-form WhatsApp text. Booking notifications no longer use it (Meta delivers free text only
 * inside the 24-hour customer service window, R25-07); they are sent as templates.
 */
export function buildWhatsAppText(details: BookingDetails, notifyType: BookingMessageType, locale: NotificationLocale = 'ru'): string {
    const { title, when, svcName, master, bizName, link, statusText, label } = commonParts(details, notifyType, locale, 'client');

    return `${title}: ${bizName}\n\n` +
        `${label('server.notifications.service')}: ${svcName}\n` +
        `${label('server.notifications.master')}: ${master}\n` +
        `${label('server.notifications.time')}: ${when}\n` +
        `${label('server.notifications.status')}: ${statusText}\n\n${link}`;
}

/**
 * Строит текст для Telegram
 */
export function buildTelegramText(details: BookingDetails, notifyType: BookingMessageType, locale: NotificationLocale = 'ru', audience: MessageAudience = 'team'): string {
    const { timezone } = details;
    // Sent with parse_mode HTML: unescaped <, > or & in a business or service name would make
    // Telegram reject the message, and tags would format or link it (API-07).
    const e = escapeHtml;
    const { title, when, svcName, master, bizName, link, statusText, label, cancel, note } = commonParts(details, notifyType, locale, audience);

    return `${e(title)}: <b>${e(bizName)}</b>\n\n` +
        `<b>${e(label('server.notifications.service'))}:</b> ${e(svcName)}\n` +
        `<b>${e(label('server.notifications.master'))}:</b> ${e(master)}\n` +
        `<b>${e(label('server.notifications.time'))}:</b> ${e(when)} (${e(timezone)})\n` +
        `<b>${e(label('server.notifications.status'))}:</b> ${e(statusText)}\n` +
        (note ? `<b>${e(label('server.notifications.clientNote'))}:</b> ${e(note)}\n` : '') +
        `${cancel.lines.map((line) => `${line.label ? `<b>${e(line.label)}:</b> ` : ''}${e(line.text)}\n`).join('')}\n` +
        `<a href="${e(link)}">${e(label('server.notifications.openBooking'))}</a>` +
        (cancel.bookAgainUrl ? `\n<a href="${e(cancel.bookAgainUrl)}">${e(label('server.notifications.bookAgain'))}</a>` : '');
}

/**
 * Title and body of a booking push notification: plain text, short enough for a lock screen. The
 * tap opens the booking from the data payload, so no link is shown. The body has the business,
 * the service and the time in the business timezone; the master's name when known. A cancellation then
 * says who (the team) and why, last: a long typed reason is what gets cut.
 */
export function buildPushMessage(details: BookingDetails, notifyType: BookingMessageType, locale: NotificationLocale = 'ru', audience: MessageAudience = 'team'): { title: string; body: string } {
    const { title, when, svcName, bizName, cancel } = commonParts(details, notifyType, locale, audience);
    const master = details.staff?.full_name?.trim();
    const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();
    return {
        title: oneLine(title).slice(0, 100),
        body: oneLine([
            [bizName, svcName, master, when].filter(Boolean).join(' · '),
            ...cancel.lines.map((line) => line.label ? `${line.label}: ${line.text}` : line.text),
        ].join('. ')).slice(0, 240),
    };
}
