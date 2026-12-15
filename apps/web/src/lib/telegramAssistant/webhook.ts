import { after } from 'next/server';

import { telegramAssistantReady } from './config';
import { telegramAssistantText } from './messages';
import { parseTelegramAssistantUpdate, type ParsedUpdate } from './parse';
import { reportTelegramAssistantSchemaMissing, runTelegramAssistantInBackground } from './service';

import { BookingChatStoreError, createBookingChatStore } from '@/lib/bookingChat/store';
import { logError, logWarn } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';

/** The immediate, best-effort calls of the webhook (a spinner on a button, a short notice); the answers go through the worker. */
async function callBot(method: 'sendMessage' | 'answerCallbackQuery', payload: Record<string, unknown>): Promise<void> {
    const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
    if (!token) return;
    try {
        await fetch(`https://api.telegram.org/bot${token}/${method}`, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(2500),
        });
    } catch {
        logWarn('TelegramAssistant', 'A quick bot call did not go through', { method });
    }
}

const notice = (parsed: ParsedUpdate, key: 'off' | 'tryAgain') =>
    callBot('sendMessage', { chat_id: parsed.telegramId, text: telegramAssistantText(parsed.locale, key) });

type Outcome = 'taken' | 'flood' | 'duplicate' | 'ignored' | 'off' | 'invalid';
const OUTCOMES: readonly Outcome[] = ['taken', 'flood', 'duplicate', 'ignored', 'off', 'invalid'];

async function receive(parsed: ParsedUpdate): Promise<Outcome> {
    if (!parsed.message) return 'invalid';
    const { rpc } = createBookingChatStore(getServiceClient(), 'telegram');
    const take = async (): Promise<Outcome> => {
        const data = await rpc('telegram_assistant_receive', { p_message: parsed.message }) as { outcome?: unknown } | null;
        return OUTCOMES.find((outcome) => outcome === data?.outcome) ?? 'invalid';
    };
    try {
        return await take();
    } catch (error) {
        if (error instanceof BookingChatStoreError && error.code === 'WHATSAPP_ASSISTANT_SCHEMA_MISSING') {
            reportTelegramAssistantSchemaMissing();
            return 'off';
        }
        // The same update id: a first try that did go through answers duplicate, and its row is worked off by the cron.
        return take();
    }
}

/**
 * The booking assistant's part of the shared bot webhook, after the profile link and web login handlers and before the mobile
 * sign-in. True = the update is handled. Any switch off = only its own link and buttons are answered («not available»), the
 * rest goes on exactly as without the feature. Never throws: a failure here must not cost the bot a sign-in.
 */
export async function handleTelegramAssistantUpdate(update: unknown): Promise<boolean> {
    const parsed = parseTelegramAssistantUpdate(update);
    if (!parsed) return false;
    const unavailable = async () => {
        if (!parsed.explicit) return false;
        if (parsed.callbackId) {
            await callBot('answerCallbackQuery', { callback_query_id: parsed.callbackId, text: telegramAssistantText(parsed.locale, 'off') });
        } else {
            await notice(parsed, 'off');
        }
        return true;
    };
    if (!telegramAssistantReady()) return unavailable();
    let outcome: Outcome;
    try {
        outcome = await receive(parsed);
    } catch (error) {
        logError('TelegramAssistant', 'The message was not stored', { code: error instanceof Error ? error.message : 'unknown' });
        await Promise.all([notice(parsed, 'tryAgain'), parsed.callbackId ? callBot('answerCallbackQuery', { callback_query_id: parsed.callbackId }) : null]);
        return true;
    }
    if (outcome === 'off') return unavailable();
    if (outcome === 'invalid' && !parsed.explicit) return false;
    if (outcome === 'taken' || outcome === 'duplicate') after(runTelegramAssistantInBackground);
    // Stops the spinner on the button; the answer itself comes as a message. A press over the flood limit gets no message: say so here.
    if (parsed.callbackId) {
        await callBot('answerCallbackQuery', { callback_query_id: parsed.callbackId, ...(outcome === 'flood' ? { text: telegramAssistantText(parsed.locale, 'tooFast') } : {}) });
    }
    return true;
}
