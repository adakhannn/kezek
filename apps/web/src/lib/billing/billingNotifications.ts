import { resolveBusinessTimeZone } from '@shared-client/timezone';
import { formatInTimeZone } from 'date-fns-tz';

import { getRecipient, type AdminClient } from '@/lib/businessRoleApplicationNotificationService';
import { getSiteOrigin } from '@/lib/env';
import { escapeHtml } from '@/lib/htmlEscape';
import { logError, logWarn } from '@/lib/log';
import { notificationText, type NotificationLocale, type NotificationTextKey } from '@/lib/notifications/notificationText';
import { sendOutboxDelivery } from '@/lib/notifications/outboxTransport';
import { listPushTokens, removeInvalidPushToken } from '@/lib/pushTokens';
import { sendEmail } from '@/lib/senders/email';
import { sendTelegram } from '@/lib/senders/telegram';
import type { DbClient } from '@/lib/supabaseTypes';

/**
 * Tariff messages to the owner of a business (TARIFFS §8): the daily reminders the cron sends from
 * billing_notifications, and the super admin's payment decisions. E-mail goes only to verified
 * notification addresses or the confirmed sign-in address, Telegram only to a verified, enabled chat
 * (the same recipient rule as role applications, security package 3A); the text is in the owner's
 * language. Push goes to the owner's app installs (push_tokens); a tap opens the «Тариф» screen of the
 * business (data { type: 'billing', bizId, kind }).
 */

export type BillingNoticeKind = 'trial_ending' | 'trial_ended' | 'renewal_due' | 'past_due' | 'grace_ending' | 'moved_to_free'
    | 'payment_confirmed' | 'payment_rejected' | 'whatsapp_used_up';

const KEYS: Record<BillingNoticeKind, string> = {
    trial_ending: 'billingTrialEnding',
    trial_ended: 'billingTrialEnded',
    renewal_due: 'billingRenewalDue',
    past_due: 'billingPastDue',
    grace_ending: 'billingGraceEnding',
    moved_to_free: 'billingMovedToFree',
    payment_confirmed: 'billingPaymentConfirmed',
    payment_rejected: 'billingPaymentRejected',
    whatsapp_used_up: 'billingWhatsappUsedUp',
};

/** The payload field that holds the date each message names. */
const DATE_FIELD: Partial<Record<BillingNoticeKind, string>> = {
    trial_ending: 'trial_ends_at',
    renewal_due: 'period_end',
    past_due: 'grace_ends_at',
    grace_ending: 'grace_ends_at',
    payment_confirmed: 'period_end',
    whatsapp_used_up: 'resets_at',
};

export function isBillingNoticeKind(value: unknown): value is BillingNoticeKind {
    return typeof value === 'string' && value in KEYS;
}

type Admin = Pick<DbClient, 'from' | 'auth'>;

/** Longest push text on a lock screen; the full text is in the app, Telegram and e-mail. */
const PUSH_BODY_MAX = 240;

/** One push per app install of the owner; a gone install loses its token. Never throws. */
async function billingPushes(admin: Admin, ownerId: string, notice: { bizId: string; kind: BillingNoticeKind }, title: string, text: string) {
    let tokens: Array<{ token: string }> = [];
    try {
        tokens = await listPushTokens(admin as DbClient, [ownerId]);
    } catch (error) {
        logWarn('BillingNotice', 'Push tokens unavailable', { bizId: notice.bizId, error });
        return [];
    }
    const body = text.length > PUSH_BODY_MAX ? `${text.slice(0, PUSH_BODY_MAX - 1).trimEnd()}…` : text;
    return tokens.map(({ token }) => sendOutboxDelivery(`billing-${notice.bizId}`, {
        delivery_key: `push:${token}`,
        channel: 'push',
        payload: {
            to: token, title, body, data: { type: 'billing', bizId: notice.bizId, kind: notice.kind },
            sound: 'default', priority: 'high', channelId: 'default',
        },
        status: 'pending', sent_at: null, first_attempt_at: null, last_error_code: null,
    }, fetch, { removePushToken: gone => removeInvalidPushToken(admin as DbClient, gone) }));
}
type PlanNames = Record<string, { name_ru: string; name_ky: string; name_en: string }>;

export type BillingNoticeResult = { sent: boolean; channels: string[]; skipped?: 'no_owner' | 'no_channel' };

function planName(plans: PlanNames, code: unknown, locale: NotificationLocale): string {
    const plan = typeof code === 'string' ? plans[code] : undefined;
    if (!plan) return typeof code === 'string' ? code : '';
    return locale === 'ky' ? plan.name_ky : locale === 'en' ? plan.name_en : plan.name_ru;
}

/** Subject and text of a notice in `locale`. Exported for tests. */
export function renderBillingNotice(kind: BillingNoticeKind, locale: NotificationLocale, values: {
    business: string; tz: string; plans: PlanNames; payload: Record<string, unknown>; origin: string;
}) {
    const { payload } = values;
    const dateValue = DATE_FIELD[kind] ? payload[DATE_FIELD[kind] as string] : undefined;
    const date = typeof dateValue === 'string' && dateValue ? formatInTimeZone(new Date(dateValue), values.tz, 'dd.MM.yyyy') : '';
    const number = (value: unknown, share = 1) => (typeof value === 'number'
        ? new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value / share) : '');
    const params = {
        business: values.business,
        plan: planName(values.plans, payload.plan_code, locale),
        date,
        number: typeof payload.number === 'string' ? payload.number : '',
        amount: number(payload.total_tyiyn, 100),
        limit: number(payload.limit),
        reason: typeof payload.reason === 'string' ? payload.reason : '',
        origin: values.origin,
    };
    const key = (suffix: 'Subject' | 'Text') => `server.notifications.${KEYS[kind]}${suffix}` as NotificationTextKey;
    return { subject: notificationText(locale, key('Subject'), params), text: notificationText(locale, key('Text'), params) };
}

/** Sends one notice to the owner of the business; never throws. sent=false means retry later. */
export async function sendBillingNotice(admin: Admin, notice: { bizId: string; kind: BillingNoticeKind; payload: Record<string, unknown> | object }): Promise<BillingNoticeResult> {
    try {
        const [{ data: business, error: bizError }, { data: plans, error: planError }] = await Promise.all([
            admin.from('businesses').select('name,owner_id,tz').eq('id', notice.bizId).maybeSingle(),
            admin.from('billing_plans').select('code,name_ru,name_ky,name_en'),
        ]);
        if (bizError || planError) {
            logError('BillingNotice', 'Business or plans could not be read', { bizId: notice.bizId, error: bizError ?? planError });
            return { sent: false, channels: [] };
        }
        if (!business?.owner_id) return { sent: true, channels: [], skipped: 'no_owner' };
        const recipient = await getRecipient(admin as unknown as AdminClient, business.owner_id, {});
        const names: PlanNames = Object.fromEntries((plans ?? []).map(plan => [plan.code, plan]));
        const { subject, text } = renderBillingNotice(notice.kind, recipient.locale, {
            business: business.name, tz: resolveBusinessTimeZone(business.tz), plans: names,
            payload: notice.payload as Record<string, unknown>, origin: getSiteOrigin(),
        });
        const deliveries: Array<{ channel: string; promise: Promise<unknown> }> = [];
        if (recipient.canReceiveEmail) {
            for (const email of recipient.emails) {
                deliveries.push({ channel: 'email', promise: sendEmail({ to: email, subject, text, html: `<p>${escapeHtml(text)}</p>` }) });
            }
        }
        if (recipient.canReceiveTelegram && recipient.telegramId) {
            deliveries.push({ channel: 'telegram', promise: sendTelegram({ chatId: recipient.telegramId, text: escapeHtml(text) }) });
        }
        for (const promise of await billingPushes(admin, business.owner_id, notice, subject, text)) {
            deliveries.push({ channel: 'push', promise });
        }
        if (deliveries.length === 0) return { sent: true, channels: [], skipped: 'no_channel' };
        const results = await Promise.allSettled(deliveries.map(delivery => delivery.promise));
        const channels = [...new Set(deliveries.filter((_, i) => results[i].status === 'fulfilled').map(delivery => delivery.channel))];
        if (channels.length < deliveries.length) {
            logWarn('BillingNotice', 'Some deliveries failed', { bizId: notice.bizId, kind: notice.kind, delivered: channels });
        }
        return { sent: channels.length > 0, channels };
    } catch (error) {
        logError('BillingNotice', 'Notice failed', { bizId: notice.bizId, kind: notice.kind, error });
        return { sent: false, channels: [] };
    }
}
