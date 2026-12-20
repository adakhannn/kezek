import { getWhatsAppAuthTemplateLanguage, getWhatsAppOtpTemplateTranslation } from '@/lib/env';
import { logWarn } from '@/lib/log';
import { sendWhatsApp } from '@/lib/senders/whatsapp';
import type { ServerLocale } from '@/lib/serverMessages';
import { recordWhatsAppCodeSend, type WhatsAppCodePurpose } from '@/lib/whatsAppCodeDelivery';

type WhatsAppMessage = Parameters<typeof sendWhatsApp>[0];
type TemplateMessage = WhatsAppMessage & { template: NonNullable<WhatsAppMessage['template']> };

/**
 * Meta did not send because of the translation itself: it does not exist (132001), or is paused (132015) or disabled
 * (132016) for quality. Nothing reached the person, so the same code may go once more in the default translation.
 */
const TRANSLATION_UNUSABLE = new Set([132001, 132015, 132016]);

/**
 * The language code of the OTP template (B-007): the translation of the language picked on the screen when the owner set
 * its code, otherwise the single language used before. Null = the request names no language.
 */
export function whatsAppOtpTemplateLanguage(locale: ServerLocale | null): string {
    return (locale && getWhatsAppOtpTemplateTranslation(locale)) || getWhatsAppAuthTemplateLanguage();
}

/**
 * Sends an OTP template message; when Meta has no usable translation in that language, once more in the default one. A
 * wrong language must never cost the person their sign-in. Returns the language the message went in. What Meta answered is
 * kept for the super-admin (B-019).
 */
export async function sendWhatsAppOtpTemplate(message: TemplateMessage, purpose: WhatsAppCodePurpose): Promise<string> {
    try {
        const { language, answer } = await sendInUsableLanguage(message);
        await recordWhatsAppCodeSend({ purpose, phone: message.to, answer });
        return language;
    } catch (error) {
        await recordWhatsAppCodeSend({ purpose, phone: message.to, error });
        throw error;
    }
}

async function sendInUsableLanguage(message: TemplateMessage): Promise<{ language: string; answer: unknown }> {
    try {
        return { answer: await sendWhatsApp(message), language: message.template.language };
    } catch (error) {
        const fallback = getWhatsAppAuthTemplateLanguage();
        const code = (error as { providerCode?: unknown } | null)?.providerCode;
        if (typeof code !== 'number' || !TRANSLATION_UNUSABLE.has(code) || fallback === message.template.language) throw error;
        logWarn('WhatsAppOtpTemplate', 'The OTP template translation is not usable; the default language is sent', {
            language: message.template.language, fallback, providerCode: code,
        });
        return { answer: await sendWhatsApp({ ...message, template: { ...message.template, language: fallback } }), language: fallback };
    }
}
