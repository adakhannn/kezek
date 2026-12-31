import { whatsAppAssistantNumber, whatsAppAssistantReady } from './config';
import { whatsAppAssistantText } from './messages';
import { whatsAppSalonLink } from './text';

import { createChatSettings, type ChatSettings } from '@/lib/bookingChat/settings';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';

/** The business side of «Запись через WhatsApp»: the shared settings (src/lib/bookingChat/settings.ts) with its wa.me link. */
export type WhatsAppSettings = ChatSettings;

const CODE = /^[a-z2-9]{6}$/;

/** The prefilled first message: «Запись в «{salon}» #k-<code>» in the page language. */
export function salonWhatsAppUrl(code: string | null, salonName: string, locale: ReportsLocale): string | null {
    const number = whatsAppAssistantNumber();
    if (!number || !code || !CODE.test(code)) return null;
    const name = salonName.replace(/[\r\n]+/g, ' ').trim().slice(0, 80);
    return whatsAppSalonLink(number, whatsAppAssistantText(locale, 'server.whatsAppAssistant.prefill', { salon: name, code }));
}

const settings = createChatSettings({ logScope: 'WhatsAppAssistant', scope: {}, ready: whatsAppAssistantReady, url: salonWhatsAppUrl });

export const resetWhatsAppSwitchCache = settings.resetCache;
export const readWhatsAppSalonUrl = settings.readUrl;
export const readWhatsAppSalonUrls = settings.readUrls;
export const readWhatsAppSettings = settings.read;
export const setWhatsAppEnabled = settings.setEnabled;
