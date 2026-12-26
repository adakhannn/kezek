import { createHash } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { ParticipantDataService } from './ParticipantDataService';
import { notificationLocale, notificationServiceName, notificationText, type NotificationLocale } from './notificationText';
import type { PreparedDelivery } from './outboxTypes';
import type { BookingRow, ParticipantData, ReviewRequestType } from './types';
import { buildHtmlPersonal, first } from './utils';
import { whatsappRecipientPhone } from './whatsappRecipients';
import { bookingWhatsAppTemplateLanguage } from './whatsappTemplates';

import { getEmailFrom, getSiteOrigin, getWhatsAppReviewRequestTemplateName } from '@/lib/env';
import { escapeHtml } from '@/lib/htmlEscape';
import { logWarn } from '@/lib/log';
import { listPushTokens } from '@/lib/pushTokens';
import { createReviewToken, reviewLink } from '@/lib/reviewRequests/reviewToken';
import { normalizePhoneToE164 } from '@/lib/senders/sms';

const keyFor = (channel: string, recipient: string) => `${channel}:${createHash('sha256').update(recipient).digest('hex')}`;

/** The data an app push carries: the app opens its own review screen with the token. */
export type ReviewRequestPushData = { type: 'review_request'; bookingId: string; token: string };

/** The texts of a review request in the client's language (serverNotifications.*). */
export function reviewRequestTexts(booking: BookingRow, locale: NotificationLocale) {
    const service = notificationServiceName(first(booking.services), locale);
    const master = first(booking.staff)?.full_name?.trim() || null;
    const business = first(booking.biz)?.name?.trim() || notificationText(locale, 'server.notifications.business');
    const body = master
        ? notificationText(locale, 'server.notifications.reviewRequestBody', { service, master, business })
        : notificationText(locale, 'server.notifications.reviewRequestBodyNoMaster', { service, business });
    return {
        title: notificationText(locale, 'server.notifications.reviewRequestTitle'),
        body,
        service,
        master: master ?? notificationText(locale, 'server.notifications.master'),
        business,
        action: notificationText(locale, 'server.notifications.reviewRequestAction'),
        note: notificationText(locale, 'server.notifications.reviewRequestNote'),
    };
}

// Meta rejects a template parameter with a line break, a tab or more than four consecutive spaces.
const templateParameter = (value: string) => value.replace(/\s+/g, ' ').trim().slice(0, 200) || '-';
const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

/**
 * The WhatsApp number of a review request: an account's verified, enabled WhatsApp number (the rule of
 * booking messages); for a booking without an account only the phone the guest typed into the public
 * booking form (bookings.source 'guest'), never a phone a business typed at the desk. A guest phone is not
 * verified, but the business marked this visit done, so the person was at the salon with that number
 * (docs/REVIEW_REQUESTS.md «Реализация»).
 */
export function reviewRequestWhatsAppPhone(booking: BookingRow, client: ParticipantData): string | null {
    const phone = booking.client_id
        ? whatsappRecipientPhone('client', client)
        : booking.source === 'guest' ? normalizePhoneToE164(booking.client_phone) : null;
    return phone ? phone.replace(/\D/g, '') || null : null;
}

type IssueToken = (bookingId: string, hash: string) => Promise<void>;

/**
 * Whether the business keeps at least 20% of its monthly WhatsApp quota (review_request_whatsapp_allowed):
 * booking messages need the rest. Unreadable means no WhatsApp for the review request (logged).
 */
async function reviewWhatsAppAllowed(admin: SupabaseClient, bizId: string): Promise<boolean> {
    try {
        const { data, error } = await admin.rpc('review_request_whatsapp_allowed', { p_biz_id: bizId });
        if (error) logWarn('ReviewRequestPlanner', 'WhatsApp allowance could not be read', { bizId, error });
        return !error && data === true;
    } catch (error) {
        logWarn('ReviewRequestPlanner', 'WhatsApp allowance could not be read', { bizId, error });
        return false;
    }
}

async function issueTokenRpc(admin: SupabaseClient, bookingId: string, hash: string) {
    const { error } = await admin.rpc('issue_review_request_token', { p_booking_id: bookingId, p_token_hash: hash });
    if (error) throw new Error('REVIEW_TOKEN_ISSUE_FAILED');
}

/**
 * The deliveries of one review request or reminder (docs/REVIEW_REQUESTS.md): one channel, the first that
 * reaches the client — push to the app (every install), else Telegram (linked, verified, not switched
 * off), else WhatsApp (only the request, never the reminder; only with WHATSAPP_REVIEW_REQUEST_TEMPLATE_NAME,
 * an account's verified number or an online guest booking, and at least 20% of the monthly WhatsApp quota
 * left), else the verified e-mail addresses. The link is put into the prepared payload; the database
 * redacts it there when the event ends (docs/REVIEW_REQUESTS.md «Реализация»). A new link is issued only when a channel exists; an empty list means nobody
 * can be asked (the worker closes the event as obsolete 'no_channel').
 */
export async function planReviewRequest(
    admin: SupabaseClient,
    booking: BookingRow,
    type: ReviewRequestType,
    issueToken: IssueToken = (bookingId, hash) => issueTokenRpc(admin, bookingId, hash),
): Promise<PreparedDelivery[]> {
    const client = await new ParticipantDataService(admin, admin, true).getClientData(booking);
    const locale = notificationLocale(client.locale);
    const texts = reviewRequestTexts(booking, locale);
    const biz = first(booking.biz);
    const link = async () => {
        const { token, hash } = createReviewToken();
        await issueToken(booking.id, hash);
        return { token, url: reviewLink(getSiteOrigin(), token) };
    };

    if (booking.client_id) {
        const tokens = await listPushTokens(admin, [booking.client_id]);
        if (tokens.length > 0) {
            const { token } = await link();
            const data: ReviewRequestPushData = { type: 'review_request', bookingId: booking.id, token };
            return [...new Set(tokens.map(row => row.token))].map(to => ({
                key: keyFor('push', to), channel: 'push' as const,
                payload: {
                    to, title: oneLine(texts.title).slice(0, 100), body: oneLine(texts.body).slice(0, 240),
                    data, sound: 'default', priority: 'high', channelId: 'default',
                },
            }));
        }
    }

    if (client.telegramId && client.notifyTelegram && client.telegramVerified) {
        const { url } = await link();
        const e = escapeHtml;
        return [{
            key: keyFor('telegram', String(client.telegramId)), channel: 'telegram',
            payload: {
                chat_id: client.telegramId, parse_mode: 'HTML', disable_web_page_preview: true,
                text: `${e(texts.body)}\n\n<a href="${e(url)}">${e(texts.action)}</a>`,
            },
        }];
    }

    const templateName = getWhatsAppReviewRequestTemplateName();
    const phone = templateName && type === 'review_request' ? reviewRequestWhatsAppPhone(booking, client) : null;
    if (templateName && phone && biz?.id) {
        if (await reviewWhatsAppAllowed(admin, biz.id)) {
            const { url } = await link();
            const language = bookingWhatsAppTemplateLanguage(locale);
            const params = language.locale === locale ? texts : reviewRequestTexts(booking, language.locale);
            return [{
                key: keyFor('whatsapp', phone), channel: 'whatsapp',
                payload: {
                    messaging_product: 'whatsapp', recipient_type: 'individual', to: phone, type: 'template',
                    template: {
                        name: templateName,
                        language: { code: language.code },
                        components: [{
                            type: 'body',
                            // {{1}} service, {{2}} master, {{3}} salon, {{4}} link (docs/REVIEW_REQUESTS.md).
                            parameters: [params.service, params.master, params.business, url].map(text => ({ type: 'text', text: templateParameter(text) })),
                        }],
                    },
                },
            }];
        }
    }

    const from = getEmailFrom().trim();
    // Only verified, enabled addresses of the account (never the e-mail typed into a guest form).
    const emails = client.notifyEmail ? client.notificationEmails : [];
    if (from && emails.length > 0) {
        const { url } = await link();
        const e = escapeHtml;
        const html = `<div style="font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;line-height:1.6;color:#1f2937;">`
            + `<h2 style="margin:0 0 16px 0;color:#111827;font-size:20px;">${e(texts.title)}</h2>`
            + `<p style="margin:0 0 16px 0;">${e(texts.body)}</p>`
            + `<p style="margin:16px 0;text-align:center;"><a href="${e(url)}" target="_blank" rel="noopener" style="display:inline-block;background:#2563eb;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:600;">${e(texts.action)}</a></p>`
            + `<small style="color:#6b7280;font-size:12px;">${e(texts.note)}</small></div>`;
        return emails.map(email => ({
            key: keyFor('email', email), channel: 'email' as const,
            payload: {
                from, to: [email], subject: `Kelchi: ${texts.title} — ${oneLine(texts.business)}`.slice(0, 200),
                html: buildHtmlPersonal(html, client.name, 'client', locale),
                text: `${texts.body}\n\n${texts.action}: ${url}\n\n${texts.note}`,
            },
        }));
    }

    return [];
}
