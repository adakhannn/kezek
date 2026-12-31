import { telegramAssistantReady, telegramBotUsername } from './config';

import { createChatSettings } from '@/lib/bookingChat/settings';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';

/**
 * The business side of «Запись через Telegram»: the shared settings (src/lib/bookingChat/settings.ts) with its t.me link. The
 * code is the one of the WhatsApp link; the last part is the language of the page the link is on.
 */
export function businessTelegramUrl(code: string, _name: string, locale: ReportsLocale): string | null {
    const bot = telegramBotUsername();
    return bot ? `https://t.me/${bot}?start=kb1_${code}_${locale}` : null;
}

const settings = createChatSettings({ logScope: 'TelegramAssistant', scope: { p_channel: 'telegram' }, ready: telegramAssistantReady, url: businessTelegramUrl });

export const resetTelegramSwitchCache = settings.resetCache;
export const readTelegramBusinessUrl = settings.readUrl;
export const readTelegramBusinessUrls = settings.readUrls;
export const readTelegramSettings = settings.read;
export const setTelegramEnabled = settings.setEnabled;
