
import { timingSafeEqual } from 'crypto';

import { NextRequest, NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { handleBookingReplyUpdate } from '@/lib/bookingReply/webhook';
import { handleGuestTelegramUpdate } from '@/lib/guestTelegramReminders';
import { formatDateInText } from '@/lib/kyDateFormat';
import { openTelegramChat } from '@/lib/notifications/telegramRecipients';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import { getServiceClient } from '@/lib/supabaseService';
import { handleTelegramAssistantUpdate } from '@/lib/telegramAssistant/webhook';
import { writeTelegramAuthAuditEvent } from '@/lib/telegramAuthAuditLogService';
import {
    answerTelegramCallbackQuery,
    editTelegramBotMessageText,
    sendTelegramBotMessage,
    type TelegramReplyMarkup,
} from '@/lib/telegramBotApiService';
import {
    attachTelegramMobileAuthAttemptTelegramContext,
    getTelegramMobileAuthAttempt,
} from '@/lib/telegramMobileAuthAttemptService';
import { runTelegramMobileCallbackRoute } from '@/lib/telegramMobileCallbackRouteService';
import { parseTelegramMobileStartPayload } from '@/lib/telegramMobileDeepLinkPayload';
import { handleProfileLinkUpdate } from '@/lib/telegramProfileLinkWebhookService';
import { telegramLocale, telegramSignInText } from '@/lib/telegramSignInTexts';
import { handleWebLoginUpdate } from '@/lib/telegramWebLoginWebhookService';

type TelegramUser = {
    id: number;
    username?: string;
    first_name?: string;
    last_name?: string;
    language_code?: string;
};

type TelegramMessage = {
    message_id: number;
    text?: string;
    chat?: {
        id: number;
        type?: string;
    };
    from?: TelegramUser;
};

type TelegramCallbackQuery = {
    id: string;
    data?: string;
    from?: TelegramUser;
    message?: TelegramMessage;
};

type TelegramUpdate = {
    update_id?: number;
    message?: TelegramMessage;
    callback_query?: TelegramCallbackQuery;
};

const CALLBACK_PREFIX = 'km1c';

function getTimezone() {
    const raw = process.env.NEXT_PUBLIC_TZ?.trim();
    return raw || 'Asia/Bishkek';
}

function formatAttemptTime(timestampMs: number, locale: ReportsLocale) {
    const date = new Date(timestampMs);
    const timeZone = getTimezone();
    const day = formatDateInText(date, locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone });
    const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone }).format(date);
    return `${day}, ${time}`;
}

function buildSourceText(locale: ReportsLocale, params: {
    appName?: string | null;
    createdAt: number;
    region?: string | null;
    device?: string | null;
    platform?: string | null;
}) {
    const platformWithDevice = [params.device, params.platform].filter(Boolean).join(' / ');
    const unknown = telegramSignInText(locale, 'unknown');

    return telegramSignInText(locale, 'ask', {
        app: params.appName || 'Kelchi Mobile',
        time: formatAttemptTime(params.createdAt, locale),
        region: params.region || unknown,
        device: platformWithDevice || unknown,
    });
}

function buildConfirmationKeyboard(locale: ReportsLocale, nonce: string): TelegramReplyMarkup {
    return {
        inline_keyboard: [
            [
                {
                    text: telegramSignInText(locale, 'button.confirm'),
                    callback_data: `${CALLBACK_PREFIX}:ok:${nonce}`,
                },
            ],
            [
                {
                    text: telegramSignInText(locale, 'button.cancel'),
                    callback_data: `${CALLBACK_PREFIX}:cancel:${nonce}`,
                },
            ],
        ],
    };
}

function parseConfirmCallbackData(data: string): {
    decision: 'ok' | 'cancel';
    nonce: string;
} | null {
    const normalized = data.trim();
    const match = normalized.match(/^km1c:(ok|cancel):([A-Za-z0-9_-]{20,128})$/);
    if (!match) {
        return null;
    }

    return {
        decision: match[1] as 'ok' | 'cancel',
        nonce: match[2],
    };
}

async function handleTelegramStartCommand(message: TelegramMessage) {
    const chatId = message.chat?.id;
    const from = message.from;
    const text = message.text?.trim() || '';
    if (!chatId || !from) {
        return;
    }

    const locale = telegramLocale(from);
    const [, payload] = text.split(/\s+/, 2);
    if (!payload) {
        await sendTelegramBotMessage({
            chatId,
            text: telegramSignInText(locale, 'askNewLink'),
        });
        return;
    }

    const parsed = parseTelegramMobileStartPayload(payload);
    if (!parsed) {
        await sendTelegramBotMessage({
            chatId,
            text: telegramSignInText(locale, 'invalidLink'),
        });
        return;
    }

    const attempt = await getTelegramMobileAuthAttempt(parsed.nonce);
    if (!attempt) {
        await sendTelegramBotMessage({
            chatId,
            text: telegramSignInText(locale, 'notFound'),
        });
        return;
    }

    if (attempt.status !== 'pending') {
        const statusText = telegramSignInText(
            locale,
            attempt.status === 'approved' ? 'alreadyConfirmed' : attempt.status === 'expired' ? 'expired' : 'alreadyCancelled',
        );
        await sendTelegramBotMessage({
            chatId,
            text: statusText,
        });
        return;
    }

    const bindResult = await attachTelegramMobileAuthAttemptTelegramContext({
        nonce: parsed.nonce,
        telegramId: from.id,
        chatId,
        username: from.username,
        firstName: from.first_name,
        lastName: from.last_name,
    });

    if (!bindResult.ok) {
        const bindErrorText = telegramSignInText(
            locale,
            bindResult.error === 'already_bound_other_telegram' ? 'openedByOther' : 'bindFailed',
        );
        await sendTelegramBotMessage({
            chatId,
            text: bindErrorText,
        });
        return;
    }

    await sendTelegramBotMessage({
        chatId,
        text: buildSourceText(locale, {
            appName: bindResult.attempt.source?.appName,
            createdAt: bindResult.attempt.createdAt,
            region: bindResult.attempt.source?.region,
            device: bindResult.attempt.source?.device,
            platform: bindResult.attempt.source?.platform,
        }),
        replyMarkup: buildConfirmationKeyboard(locale, parsed.nonce),
    });

    await writeTelegramAuthAuditEvent({
        eventType: 'bot_start_opened',
        nonce: parsed.nonce,
        telegramId: from.id,
        status: 'pending',
        metadata: {
            chatId,
            username: from.username ?? null,
        },
    });
}

async function handleTelegramConfirmCallback(callback: TelegramCallbackQuery) {
    if (!callback.id) {
        return;
    }

    const locale = telegramLocale(callback.from);
    const parsed = callback.data ? parseConfirmCallbackData(callback.data) : null;
    if (!parsed) {
        await answerTelegramCallbackQuery({
            callbackQueryId: callback.id,
            text: telegramSignInText(locale, 'badButton'),
            showAlert: true,
        });
        return;
    }

    const from = callback.from;
    const message = callback.message;
    const chatId = message?.chat?.id;
    const messageId = message?.message_id;

    if (!from || !chatId || !messageId) {
        await answerTelegramCallbackQuery({
            callbackQueryId: callback.id,
            text: telegramSignInText(locale, 'failed'),
            showAlert: true,
        });
        return;
    }

    await answerTelegramCallbackQuery({
        callbackQueryId: callback.id,
        text: telegramSignInText(locale, parsed.decision === 'cancel' ? 'cancelling' : 'confirming'),
    });

    const decision = parsed.decision === 'cancel' ? 'cancel' : 'approve';
    await writeTelegramAuthAuditEvent({
        eventType: 'bot_decision_received',
        nonce: parsed.nonce,
        telegramId: from.id,
        decision,
        status: 'pending',
        metadata: {
            callbackQueryId: callback.id,
        },
    });

    const decisionResult = await runTelegramMobileCallbackRoute({
        body: {
            nonce: parsed.nonce,
            telegram_id: from.id,
            decision,
            first_name: from.first_name,
            last_name: from.last_name,
            username: from.username,
        },
        botSecret: process.env.TELEGRAM_MOBILE_BOT_SECRET || null,
    });

    if (!decisionResult.ok) {
        const errorText = telegramSignInText(
            locale,
            decisionResult.status === 410
                ? 'expired'
                : decisionResult.status === 409
                    ? 'alreadyHandled'
                    : decisionResult.status === 404
                        ? 'notFound'
                        : parsed.decision === 'cancel'
                            ? 'cancelFailed'
                            : 'confirmFailed',
        );

        await writeTelegramAuthAuditEvent({
            eventType: 'bot_login_failed',
            nonce: parsed.nonce,
            telegramId: from.id,
            decision,
            status: 'failed',
            reason: `decision_error_${decisionResult.status}`,
            metadata: {
                error: decisionResult.error,
                message: decisionResult.message,
            },
        });

        await editTelegramBotMessageText({
            chatId,
            messageId,
            text: errorText,
        });
        return;
    }

    await writeTelegramAuthAuditEvent({
        eventType:
            decision === 'cancel' ? 'bot_login_cancelled' : 'bot_login_approved',
        nonce: parsed.nonce,
        telegramId: from.id,
        decision,
        status: decisionResult.payload.status,
        linkage: decisionResult.payload.linkage ?? null,
    });

    await editTelegramBotMessageText({
        chatId,
        messageId,
        text: telegramSignInText(locale, parsed.decision === 'cancel' ? 'cancelled' : 'confirmed'),
    });
}

async function processTelegramWebhookUpdate(update: TelegramUpdate) {
    if (await handleProfileLinkUpdate(update)) return;
    if (await handleWebLoginUpdate(update)) return;
    // «Напоминания в Telegram» from a guest's receipt (audit P10a).
    if (await handleGuestTelegramUpdate(getServiceClient(), update)) return;
    // «Отменить» and «Перенести» under a reminder: on whatever the booking assistant's switches say.
    if (await handleBookingReplyUpdate(update)) return;
    // The booking assistant: its own links and buttons, and, when it is on, the texts nobody answered before. Every sign-in
    // payload and button is refused by its parser and goes on below.
    if (await handleTelegramAssistantUpdate(update)) return;
    const messageText = update.message?.text?.trim();
    if (messageText?.startsWith('/start') && update.message) {
        await handleTelegramStartCommand(update.message);
        return;
    }

    if (update.callback_query) {
        await handleTelegramConfirmCallback(update.callback_query);
    }
}

/** Whoever writes to the bot in their own chat can be written to, whatever Telegram said the last time (B-125). A blocked bot gets no messages. */
async function rememberOpenChat(message: TelegramMessage | undefined) {
    if (message?.chat?.type !== 'private' || message.from?.id !== message.chat.id) return;
    await openTelegramChat(getServiceClient(), message.chat.id);
}

function getExpectedWebhookSecret() {
    return process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || '';
}

export async function runTelegramWebhookPostHttp(
    request: NextRequest,
): Promise<NextResponse> {
    const expectedSecret = getExpectedWebhookSecret();
    if (!expectedSecret) {
        return createErrorResponse('service_unavailable', 'Telegram webhook is not configured', undefined, 503);
    }
    if (expectedSecret) {
        const provided = request.headers.get('x-telegram-bot-api-secret-token') || '';
        if (Buffer.byteLength(provided) !== Buffer.byteLength(expectedSecret)
            || !timingSafeEqual(Buffer.from(provided), Buffer.from(expectedSecret))) {
            return createErrorResponse('forbidden', 'Invalid telegram webhook secret', undefined, 403);
        }
    }

    const body = (await request.json()) as TelegramUpdate;
    await Promise.all([rememberOpenChat(body.message), processTelegramWebhookUpdate(body)]);

    return createSuccessResponse(undefined, { success: true });
}
