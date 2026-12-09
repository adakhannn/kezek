import { createHash } from 'node:crypto';

import type { ReturnReminderPushData } from '@shared-client/returnReminders';
import type { SupabaseClient } from '@supabase/supabase-js';

import { ParticipantDataService } from './ParticipantDataService';
import { notificationLocale, type NotificationLocale } from './notificationText';
import type { ReturnReminderSend } from './outboxStore';
import type { PreparedDelivery } from './outboxTypes';
import type { BookingRow, ParticipantData } from './types';
import { first } from './utils';
import { whatsappRecipientPhone } from './whatsappRecipients';
import { bookingWhatsAppTemplateLanguage } from './whatsappTemplates';

import { getSiteOrigin, getWhatsAppReturnReminderTemplateName } from '@/lib/env';
import { escapeHtml } from '@/lib/htmlEscape';
import { logWarn } from '@/lib/log';
import { listPushTokens } from '@/lib/pushTokens';
import { returnReminderTexts } from '@/lib/returnReminders/returnReminderText';
import { createReturnReminderToken, returnReminderLink } from '@/lib/returnReminders/returnReminderToken';
import { normalizePhoneToE164 } from '@/lib/senders/sms';

const keyFor = (channel: string, recipient: string) => `${channel}:${createHash('sha256').update(recipient).digest('hex')}`;

// Meta rejects a template parameter with a line break, a tab or more than four consecutive spaces.
const templateParameter = (value: string) => value.replace(/\s+/g, ' ').trim().slice(0, 200) || '-';
const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

type ServiceNames = { name_ru: string; name_ky?: string | null; name_en?: string | null };
type IssueToken = (bookingId: string, hash: string) => Promise<void>;

async function issueTokenRpc(admin: SupabaseClient, bookingId: string, hash: string) {
    const { error } = await admin.rpc('issue_return_reminder_token', { p_booking_id: bookingId, p_token_hash: hash });
    if (error) throw new Error('RETURN_REMINDER_TOKEN_ISSUE_FAILED');
}

/** The service that set the term, in three languages; the visit's first service when it cannot be read. */
async function drivingService(admin: SupabaseClient, booking: BookingRow, serviceId: string | null | undefined): Promise<ServiceNames | null> {
    if (serviceId) {
        const { data, error } = await admin.from('services').select('name_ru,name_ky,name_en').eq('id', serviceId).maybeSingle();
        if (!error && data && typeof (data as ServiceNames).name_ru === 'string') return data as ServiceNames;
        if (error) logWarn('ReturnReminderPlanner', 'Service name could not be read', { error });
    }
    return first(booking.services) ?? null;
}

/** Whole days from the visit to now in UTC, a fallback when the check gave none. */
function daysSince(startAt: string, nowMs: number): number {
    const start = Date.parse(startAt);
    return Number.isFinite(start) ? Math.max(0, Math.floor((nowMs - start) / 86_400_000)) : 0;
}

/**
 * Whether the business keeps at least 20% of its monthly WhatsApp quota (review_request_whatsapp_allowed, the rule
 * of review requests reused): booking messages need the rest. Unreadable means no WhatsApp (logged).
 */
async function whatsappAllowed(admin: SupabaseClient, bizId: string): Promise<boolean> {
    try {
        const { data, error } = await admin.rpc('review_request_whatsapp_allowed', { p_biz_id: bizId });
        if (error) logWarn('ReturnReminderPlanner', 'WhatsApp allowance could not be read', { bizId, error });
        return !error && data === true;
    } catch (error) {
        logWarn('ReturnReminderPlanner', 'WhatsApp allowance could not be read', { bizId, error });
        return false;
    }
}

/**
 * The WhatsApp number of a return reminder: an account's verified, enabled WhatsApp number; for a guest the E.164
 * phone of the visit (enqueue_return_reminders queues a guest only when that phone was typed into the online form).
 */
export function returnReminderWhatsAppPhone(booking: BookingRow, client: ParticipantData): string | null {
    const phone = booking.client_id ? whatsappRecipientPhone('client', client) : normalizePhoneToE164(booking.client_phone);
    return phone ? phone.replace(/\D/g, '') || null : null;
}

/**
 * The deliveries of one return reminder (docs/RETURN_REMINDERS.md): one channel, the first that reaches the
 * client — push to the app (every install; the app opens the /rr screen, old builds the anchor booking), else
 * Telegram (linked, verified, not switched off), else WhatsApp (only with WHATSAPP_RETURN_REMINDER_TEMPLATE_NAME and
 * 20% of the monthly quota left; the only channel of a guest). No e-mail. A link is issued only when a channel
 * exists; it sits in the prepared payload and is redacted when the event ends. An empty list closes the event as
 * obsolete 'no_channel'.
 */
export async function planReturnReminder(
    admin: SupabaseClient,
    booking: BookingRow,
    check: ReturnReminderSend,
    issueToken: IssueToken = (bookingId, hash) => issueTokenRpc(admin, bookingId, hash),
    now: () => number = Date.now,
): Promise<PreparedDelivery[]> {
    const client = await new ParticipantDataService(admin, admin, true).getClientData(booking);
    const locale: NotificationLocale = booking.client_id ? notificationLocale(client.locale) : 'ru';
    const biz = first(booking.biz);
    const service = await drivingService(admin, booking, check.serviceId);
    const elapsedDays = check.elapsedDays ?? daysSince(booking.start_at, now());
    const textsFor = (language: NotificationLocale) => returnReminderTexts({
        elapsedDays, service, master: first(booking.staff)?.full_name ?? null, business: biz?.name ?? null,
    }, language);
    const texts = textsFor(locale);
    const link = async () => {
        const { token, hash } = createReturnReminderToken();
        await issueToken(booking.id, hash);
        return { token, url: returnReminderLink(getSiteOrigin(), token), stopUrl: returnReminderLink(getSiteOrigin(), token, true) };
    };

    if (booking.client_id) {
        const tokens = await listPushTokens(admin, [booking.client_id]);
        if (tokens.length > 0 && biz?.id) {
            const { token } = await link();
            const data: ReturnReminderPushData = { type: 'return_reminder', token, bookingId: booking.id, bizId: biz.id };
            return [...new Set(tokens.map(row => row.token))].map(to => ({
                key: keyFor('push', to), channel: 'push' as const,
                payload: {
                    to, title: oneLine(texts.business).slice(0, 100), body: oneLine(texts.body).slice(0, 240),
                    data, sound: 'default', priority: 'high', channelId: 'default',
                },
            }));
        }

        if (client.telegramId && client.notifyTelegram && client.telegramVerified) {
            const { url, stopUrl } = await link();
            const e = escapeHtml;
            return [{
                key: keyFor('telegram', String(client.telegramId)), channel: 'telegram',
                payload: {
                    chat_id: client.telegramId, parse_mode: 'HTML', disable_web_page_preview: true,
                    text: `${e(texts.body)}\n\n<a href="${e(url)}">${e(texts.action)}</a>\n<a href="${e(stopUrl)}">${e(texts.stop)}</a>`,
                },
            }];
        }
    }

    const templateName = getWhatsAppReturnReminderTemplateName();
    const phone = templateName ? returnReminderWhatsAppPhone(booking, client) : null;
    if (templateName && phone && biz?.id && await whatsappAllowed(admin, biz.id)) {
        const { url } = await link();
        const language = bookingWhatsAppTemplateLanguage(locale);
        const params = language.locale === locale ? texts : textsFor(language.locale);
        return [{
            key: keyFor('whatsapp', phone), channel: 'whatsapp',
            payload: {
                messaging_product: 'whatsapp', recipient_type: 'individual', to: phone, type: 'template',
                template: {
                    name: templateName,
                    language: { code: language.code },
                    components: [{
                        type: 'body',
                        // {{1}} period, {{2}} service, {{3}} master, {{4}} salon, {{5}} link (docs/RETURN_REMINDERS.md).
                        parameters: [params.period, params.service, params.master, params.business, url].map(text => ({ type: 'text', text: templateParameter(text) })),
                    }],
                },
            },
        }];
    }

    return [];
}
