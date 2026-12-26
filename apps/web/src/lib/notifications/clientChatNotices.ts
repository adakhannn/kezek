/**
 * «Клиент ждёт ответа в чате» to the team and «Вам ответили в чате» to the client (docs/assistant/ASSISTANT.md §v7), through
 * client_chat_notices (20261231390000). The text of a message never leaves the chat: a notice only says that there is one.
 *
 * The team: the owner, the admins and the administrators of the open branches, not at night (22:00-09:00 of the business).
 * The client: a minute after the answer, only when they have not read it. One channel a person, the first that reaches
 * them: the app, else Telegram, else e-mail. Sent right after the request (scheduleClientChatNotices); the
 * booking-notifications cron sends the delayed and the failed ones.
 *
 * A client who called a person from Telegram (20261231440000) has the conversation there: the answers themselves are sent to
 * that chat, at once and in order, and the end of the conversation too.
 */
import type { ClientChatPushData } from '@shared-client/clientChat';
import { resolveBusinessTimeZone } from '@shared-client/timezone';
import type { SupabaseClient } from '@supabase/supabase-js';
import { after } from 'next/server';

import { isQuietHour, nextQuietEnd } from './dayOffNotificationOutbox';
import { notificationLocale, notificationText, type NotificationLocale } from './notificationText';
import { sendOutboxDelivery } from './outboxTransport';
import { ProviderDeliveryError, type StoredDelivery } from './outboxTypes';
import { readContacts } from './teamDeliveries';

import { listBusinessManagerUserIds } from '@/lib/businessManagerAccess';
import { isDeletedClientName } from '@/lib/clientCard/clientCardTypes';
import { closeAsClient } from '@/lib/clientChat/clientChatService';
import { getEmailFrom } from '@/lib/env';
import { escapeHtml } from '@/lib/htmlEscape';
import { logError } from '@/lib/log';
import { listPushTokens, removeInvalidPushToken } from '@/lib/pushTokens';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbClient } from '@/lib/supabaseTypes';
import { telegramSenderHash } from '@/lib/telegramAssistant/config';

type NoticeRow = {
    id: string;
    lease_token: string;
    audience: 'staff' | 'client';
    thread_id: string;
    biz_id: string;
    client_id: string;
    sent_user_ids: string[];
};
type Business = { name: string; slug: string; ownerId: string | null; tz: string };
export type ClientChatNoticeResult = { claimed: number; sent: number; skipped: number; retried: number; deferred: number; failed: number; errors: number; unavailable?: boolean };

const SCOPE = 'ClientChatNotices';
const MISSING_FUNCTION_CODES = new Set(['PGRST202', '42883', '42P01']);

async function readBusiness(admin: SupabaseClient, bizId: string): Promise<Business | null> {
    const { data, error } = await admin.from('businesses').select('name,slug,owner_id,tz').eq('id', bizId).maybeSingle();
    if (error) throw new Error('business_read_failed');
    const row = data as { name: string | null; slug: string | null; owner_id: string | null; tz: string | null } | null;
    return row?.slug ? { name: row.name ?? '', slug: row.slug, ownerId: row.owner_id, tz: resolveBusinessTimeZone(row.tz) } : null;
}

/** Who answers (private.client_chat_can_answer) and where their inbox is: the cabinet, or the administrator's desk. */
async function readTeam(admin: SupabaseClient, bizId: string, ownerId: string | null): Promise<Map<string, string>> {
    const [managers, desks] = await Promise.all([
        listBusinessManagerUserIds(admin as unknown as DbClient, bizId, ownerId),
        admin.from('branch_admins').select('user_id,branch_id,branches!inner(biz_id,is_active)').eq('branches.biz_id', bizId).eq('branches.is_active', true),
    ]);
    if (desks.error) throw new Error('administrators_read_failed');
    const paths = new Map<string, string>(managers.map((userId) => [userId, '/dashboard/messages']));
    for (const row of (desks.data ?? []) as unknown as Array<{ user_id: string; branch_id: string }>) {
        if (!paths.has(row.user_id)) paths.set(row.user_id, `/administrator/messages?branch=${row.branch_id}`);
    }
    return paths;
}

function messageOf(row: NoticeRow, business: Business, clientName: string | null, locale: NotificationLocale): { title: string; body: string; button: string } {
    return row.audience === 'staff'
        ? {
            title: notificationText(locale, 'server.notifications.clientChat.staffTitle'),
            body: notificationText(locale, 'server.notifications.clientChat.staffBody', {
                name: clientName || notificationText(locale, 'server.notifications.clientChat.someClient'), business: business.name,
            }),
            button: notificationText(locale, 'server.notifications.clientChat.staffOpen'),
        }
        : {
            title: notificationText(locale, 'server.notifications.clientChat.clientTitle'),
            body: notificationText(locale, 'server.notifications.clientChat.clientBody', { business: business.name }),
            button: notificationText(locale, 'server.notifications.clientChat.clientOpen'),
        };
}

const delivery = (channel: StoredDelivery['channel'], key: string, payload: Record<string, unknown>): StoredDelivery =>
    ({ delivery_key: key, channel, payload, status: 'pending', sent_at: null, first_attempt_at: null, last_error_code: null });

async function deliver(admin: SupabaseClient, row: NoticeRow, business: Business, fetchImpl: typeof fetch): Promise<{ outcome: 'sent' | 'skipped' | 'retry' | 'failed'; sent: string[]; error?: string }> {
    const paths = row.audience === 'staff' ? await readTeam(admin, row.biz_id, business.ownerId) : new Map([[row.client_id, `/b/${business.slug}?chat=staff`]]);
    const pending = [...paths.keys()].filter((userId) => !row.sent_user_ids.includes(userId));
    if (pending.length === 0) return { outcome: 'sent', sent: [] };
    const [contacts, tokens, client] = await Promise.all([
        readContacts(admin, pending, row.audience === 'staff' ? business.ownerId : null),
        listPushTokens(admin as unknown as DbClient, pending),
        row.audience === 'staff' ? admin.from('profiles').select('full_name').eq('id', row.client_id).maybeSingle() : null,
    ]);
    const fullName = (client?.data as { full_name?: string | null } | null)?.full_name ?? null;
    const clientName = isDeletedClientName(fullName) ? null : fullName;
    const push: ClientChatPushData = row.audience === 'staff'
        ? { type: 'client_chat', bizId: row.biz_id, threadId: row.thread_id }
        : { type: 'client_chat_reply', slug: business.slug };
    const from = getEmailFrom();
    const event = `client-chat-${row.id}`;
    const sent: string[] = [];
    let delivered = 0;
    let retry = false;
    let refused = false;

    for (const userId of pending) {
        const contact = contacts.get(userId);
        const { title, body, button } = messageOf(row, business, clientName, contact?.locale ?? 'ru');
        const url = `${getPublicSiteOrigin()}${paths.get(userId)}`;
        const installs = [...new Set(tokens.filter((token) => token.user_id === userId).map((token) => token.token))];
        const deliveries = installs.length
            ? installs.map((token) => delivery('push', `push:${token}`, { to: token, title, body, data: push, sound: 'default', priority: 'high', channelId: 'default' }))
            : contact?.telegramId
                ? [delivery('telegram', `telegram:${userId}`, {
                    chat_id: contact.telegramId, text: `<b>${escapeHtml(title)}</b>\n${escapeHtml(body)}`, parse_mode: 'HTML', disable_web_page_preview: true,
                    reply_markup: { inline_keyboard: [[{ text: button, url }]] },
                })]
                : from ? (contact?.emails ?? []).slice(0, 1).map((email) => delivery('email', `email:${userId}`, {
                    from, to: [email], subject: `Kelchi: ${title}`, text: `${body}\n\n${url}`,
                    html: `<p>${escapeHtml(body)}</p><p><a href="${escapeHtml(url)}">${escapeHtml(button)}</a></p>`,
                })) : [];
        const results = await Promise.allSettled(deliveries.map((one) => sendOutboxDelivery(event, one, fetchImpl, {
            removePushToken: (gone) => removeInvalidPushToken(admin as unknown as DbClient, gone),
        })));
        // An unknown provider outcome may have reached the person: never sent twice.
        const outcomes = results.map((result) => (result.status === 'fulfilled' ? 'delivered'
            : result.reason instanceof ProviderDeliveryError ? (result.reason.outcome === 'ambiguous' ? 'delivered' : result.reason.outcome) : 'retry'));
        if (outcomes.includes('delivered')) delivered += 1;
        else if (outcomes.includes('retry')) { retry = true; continue; }
        else if (outcomes.length) refused = true;
        sent.push(userId);
    }
    if (retry) return { outcome: 'retry', sent, error: 'provider_unavailable' };
    if (delivered > 0 || row.sent_user_ids.length > 0) return { outcome: 'sent', sent };
    return refused ? { outcome: 'failed', sent, error: 'provider_refused' } : { outcome: 'skipped', sent, error: 'no_channel' };
}

/** The language of the conversation in Telegram, else of the profile. A reading that fails must not hold the answers. */
async function conversationLocale(admin: SupabaseClient, telegramId: number, preferred: string | null): Promise<NotificationLocale> {
    const hash = telegramSenderHash(telegramId);
    const { data } = hash ? await admin.from('whatsapp_assistant_contacts').select('locale').eq('phone_hash', hash).maybeSingle() : { data: null };
    return notificationLocale((data as { locale?: string } | null)?.locale ?? preferred);
}

type Unsent = { ended: boolean; messages: Array<{ id: number; text: string }> };

/** The answers of a conversation held in Telegram. Null = it is not one, or the Telegram is gone: an ordinary notice then. */
async function deliverToTelegram(admin: SupabaseClient, row: NoticeRow, business: Business, fetchImpl: typeof fetch): Promise<Awaited<ReturnType<typeof deliver>> | null> {
    const { data, error } = await admin.rpc('client_chat_telegram_unsent', { p_thread: row.thread_id });
    if (error) {
        if (MISSING_FUNCTION_CODES.has(error.code ?? '')) return null;
        throw new Error('telegram_answers_read_failed');
    }
    const unsent = data as Unsent | null;
    if (!unsent) return null;
    // The chat is the client's own request: the switch of the Telegram notifications is not for it.
    const { data: profile, error: failed } = await admin.from('profiles').select('telegram_id,telegram_verified,preferred_locale').eq('id', row.client_id).maybeSingle();
    if (failed) throw new Error('telegram_contact_read_failed');
    const person = profile as { telegram_id: number | null; telegram_verified: boolean | null; preferred_locale: string | null } | null;
    if (!person?.telegram_id || !person.telegram_verified) return null;
    const locale = await conversationLocale(admin, Number(person.telegram_id), person.preferred_locale);
    const parts = [
        ...unsent.messages.map((message) => ({ id: message.id, text: `${notificationText(locale, 'server.notifications.clientChat.telegramAnswer', { business: business.name })}\n${message.text}` })),
        ...(unsent.ended ? [{ id: null, text: notificationText(locale, 'server.notifications.clientChat.telegramEnded', { business: business.name }) }] : []),
    ];
    for (const part of parts) {
        try {
            await sendOutboxDelivery(`client-chat-${row.id}`, delivery('telegram', `telegram:${row.client_id}:${part.id ?? 'end'}`, {
                chat_id: Number(person.telegram_id), text: part.text, link_preview_options: { is_disabled: true },
            }), fetchImpl);
        } catch (problem) {
            const outcome = problem instanceof ProviderDeliveryError ? problem.outcome : 'retry';
            if (outcome === 'retry') return { outcome: 'retry', sent: [], error: 'provider_unavailable' };
            if (outcome !== 'ambiguous') {
                // The bot is blocked: nobody is there to answer.
                await closeAsClient(admin as unknown as DbClient, row.biz_id, row.client_id);
                return { outcome: 'failed', sent: [], error: 'provider_refused' };
            }
        }
        if (part.id !== null) {
            const { error: kept } = await admin.rpc('client_chat_telegram_sent', { p_thread: row.thread_id, p_message: part.id });
            if (kept) throw new Error('telegram_answer_not_marked');
        }
    }
    return { outcome: 'sent', sent: [row.client_id] };
}

/** Claims the due notices and sends them. Never throws. */
export async function runClientChatNoticeWorker(params: { admin?: SupabaseClient; limit?: number; fetchImpl?: typeof fetch; now?: () => Date } = {}): Promise<ClientChatNoticeResult> {
    const result: ClientChatNoticeResult = { claimed: 0, sent: 0, skipped: 0, retried: 0, deferred: 0, failed: 0, errors: 0 };
    let admin: SupabaseClient;
    let rows: NoticeRow[];
    try {
        admin = params.admin ?? getServiceClient({ timeoutMs: 5000 }) as unknown as SupabaseClient;
        const { data, error } = await admin.rpc('client_chat_claim_notices', { p_limit: params.limit ?? 20, p_lease_seconds: 90 });
        if (error) {
            if (MISSING_FUNCTION_CODES.has(error.code ?? '')) return { ...result, unavailable: true };
            throw new Error(error.code ?? 'claim_failed');
        }
        rows = (Array.isArray(data) ? data : []) as NoticeRow[];
    } catch (error) {
        logError(SCOPE, 'Claim failed', error);
        return { ...result, errors: 1 };
    }
    result.claimed = rows.length;
    const now = (params.now ?? (() => new Date()))();
    for (const row of rows) {
        let dueAt: string | null = null;
        let done: Awaited<ReturnType<typeof deliver>>;
        try {
            const business = await readBusiness(admin, row.biz_id);
            if (!business) done = { outcome: 'skipped', sent: [], error: 'business_gone' };
            else if (row.audience === 'staff' && isQuietHour(now, business.tz)) {
                dueAt = nextQuietEnd(now, business.tz).toISOString();
                done = { outcome: 'retry', sent: [] };
            } else {
                const fetchImpl = params.fetchImpl ?? fetch;
                done = (row.audience === 'client' ? await deliverToTelegram(admin, row, business, fetchImpl) : null) ?? await deliver(admin, row, business, fetchImpl);
            }
        } catch (error) {
            done = { outcome: 'retry', sent: [], error: error instanceof Error ? error.message.slice(0, 80) : 'send_failed' };
        }
        const { data: status, error } = await admin.rpc('client_chat_finish_notice', {
            p_id: row.id, p_lease_token: row.lease_token, p_outcome: done.outcome, p_sent_user_ids: done.sent, p_error: done.error ?? null, p_due_at: dueAt,
        });
        if (error) {
            result.errors += 1;
            logError(SCOPE, 'Finish failed', { noticeId: row.id, code: error.code ?? null });
        } else if (status === 'failed') {
            result.failed += 1;
            logError(SCOPE, 'Client chat notice failed for good', { noticeId: row.id, audience: row.audience, cause: done.error });
        } else if (dueAt) result.deferred += 1;
        else if (status === 'sent') result.sent += 1;
        else if (status === 'pending') result.retried += 1;
        else result.skipped += 1;
    }
    return result;
}

/** After a message of either side, once the response went out. What fails here the cron sends later. */
export function scheduleClientChatNotices(): void {
    const send = async () => { await runClientChatNoticeWorker({ limit: 10 }); };
    try {
        after(send);
    } catch {
        void send();
    }
}
