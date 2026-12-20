import { BOOKING_BUTTON_PREFIX, parseBookingButton } from './buttons';
import { bookingReplyText } from './messages';
import { runBookingStep, type StepReply } from './steps';

import { logDebug, logError } from '@/lib/log';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';
import { telegramSenderHash } from '@/lib/telegramAssistant/config';
import { answerTelegramCallbackQuery, editTelegramBotMessageText, sendTelegramBotMessage } from '@/lib/telegramBotApiService';

export type BookingReplyUpdate = {
    callback_query?: {
        id: string; data?: string; from?: { id: number; language_code?: string };
        message?: { message_id?: number; chat?: { id: number; type?: string } };
    };
};

const LOCALES: readonly ReportsLocale[] = ['ru', 'ky', 'en'];
const localeOf = (value: unknown) => LOCALES.find((locale) => typeof value === 'string' && value.slice(0, 2).toLowerCase() === locale);

/**
 * «Отменить» / «Перенести» under a reminder in the shared bot (docs/BOOKING_CANCELLATION.md). Part of the notifications, not of
 * the booking assistant: it answers whatever the assistant's switches and /stop say. The person is the account with a
 * verified link to this Telegram, or a guest with the bookings they made in this chat; the press comes through the webhook's secret. Never throws: a failure here must not make
 * Telegram repeat the update and hold everybody's sign-in.
 */
export async function handleBookingReplyUpdate(update: BookingReplyUpdate): Promise<boolean> {
    const callback = update.callback_query;
    if (!callback?.data?.startsWith(BOOKING_BUTTON_PREFIX)) return false;
    const { from, message } = callback;
    const chatId = message?.chat?.id;
    const press = parseBookingButton(callback.data);
    await answerTelegramCallbackQuery({ callbackQueryId: callback.id });
    if (!from || !press || !Number.isSafeInteger(from.id) || message?.chat?.type !== 'private' || chatId !== from.id) return true;

    let locale = press.locale ?? localeOf(from.language_code) ?? 'ru';
    let reply: StepReply;
    try {
        const admin = getServiceClient();
        const { data, error } = await admin.from('profiles').select('id,preferred_locale').eq('telegram_id', from.id).eq('telegram_verified', true).maybeSingle();
        if (error) throw error;
        // A button from the booking chat keeps the language of that conversation; a reminder's has none: the profile's.
        locale = press.locale ?? localeOf(data?.preferred_locale) ?? locale;
        // Without a linked account: the bookings made in this very chat.
        const guestHash = data ? null : telegramSenderHash(from.id);
        const person = data ? { accountId: data.id } : guestHash ? { guestHash } : null;
        reply = await runBookingStep({ admin, anon: createSupabaseAnonClient() as never, origin: getPublicSiteOrigin() }, person, press, locale);
        logDebug('BookingReply', 'A button of a reminder was pressed', { step: press.step, outcome: reply.outcome });
    } catch (error) {
        logError('BookingReply', 'A button of a reminder failed', error);
        // The same press again, so that nobody looks for the reminder.
        const again = press.step === 'y' ? 'button.yesCancel' : press.step === 'p' ? 'button.yesMove' : press.step === 'c' ? 'button.cancel' : 'button.move';
        reply = { text: bookingReplyText(locale, 'failed'), keyboard: press.step === 'k' ? [] : [[{ text: bookingReplyText(locale, again), callback_data: callback.data }]], outcome: 'failed' };
    }
    const replyMarkup = { inline_keyboard: reply.keyboard };
    // The first press answers below the reminder, which stays; the next ones change that answer.
    const first = press.step === 'c' || (press.step === 'm' && press.arg === null);
    try {
        if (!first && message.message_id) {
            try {
                await editTelegramBotMessageText({ chatId, messageId: message.message_id, text: reply.text, replyMarkup });
                return true;
            } catch (error) {
                // Pressed twice: the text is there already.
                if (error instanceof Error && /not modified/i.test(error.message)) return true;
            }
        }
        await sendTelegramBotMessage({ chatId, text: reply.text, replyMarkup });
    } catch (error) {
        logError('BookingReply', 'The answer to a button was not sent', error);
    }
    return true;
}
