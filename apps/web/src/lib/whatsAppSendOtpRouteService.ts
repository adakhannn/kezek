import {
    getWhatsAppAuthTemplateName,
    hasUsableWhatsAppOtpHashSecret,
} from '@/lib/env';
import { createProfileWhatsAppOtpStore, type ProfileWhatsAppOtpStore } from '@/lib/profileWhatsAppOtpStore';
import { normalizePhoneToE164 } from '@/lib/senders/sms';
import { sendWhatsApp } from '@/lib/senders/whatsapp';
import type { ServerLocale } from '@/lib/serverMessages';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';
import { hashWhatsappOtp } from '@/lib/whatsAppOtpHash';
import { normalizeWhatsAppOtpPhone, reserveWhatsAppOtpSend, whatsAppOtpDenialFields, whatsAppOtpPhoneRefusal } from '@/lib/whatsAppOtpLimits';
import { sendWhatsAppOtpTemplate, whatsAppOtpTemplateLanguage } from '@/lib/whatsAppOtpTemplate';
import {
    type WhatsAppSendOtpResult as SendResult,
    sendProfileWhatsAppOtp,
    type WhatsAppSendOtpResult,
    type WhatsAppSendOtpSupabaseLike,
} from '@/lib/whatsAppSendOtpService';

export type WhatsAppSendOtpRouteResult = WhatsAppSendOtpResult;

/** Profile linking sends codes only to allowed countries, within the phone, account, address and service limits. */
export async function reserveProfileOtpSend({ phone, userId, address }: { phone: string; userId: string; address?: string }): Promise<Extract<SendResult, { ok: false }> | null> {
    const allowed = normalizeWhatsAppOtpPhone(phone);
    if (!allowed.ok) {
        const refusal = whatsAppOtpPhoneRefusal(allowed.reason);
        return { ok: false, error: 'validation', message: refusal.message, details: refusal.details, status: refusal.status };
    }
    const denial = await reserveWhatsAppOtpSend({ phone: allowed.phone, accountId: userId, address });
    if (!denial) return null;
    const fields = whatsAppOtpDenialFields(denial);
    return { ok: false, error: fields.error === 'service_unavailable' ? 'service_unavailable' : 'rate_limit', message: fields.message, details: fields.details, status: fields.status };
}

/** The code in the chosen translation (requireTemplate: there is always a template). */
async function sendProfileOtpMessage(message: Parameters<typeof sendWhatsApp>[0]): Promise<void> {
    if (message.template) await sendWhatsAppOtpTemplate({ ...message, template: message.template }, 'profile');
    else await sendWhatsApp(message);
}

export async function runWhatsAppSendOtpRoute({
    supabase,
    phone,
    address,
    locale = null,
    otpStore,
}: {
    supabase: WhatsAppSendOtpSupabaseLike;
    phone?: string;
    /** The trusted client address (whatsAppOtpLimits). */
    address?: string;
    /** The language of the profile screen; null = not known, the default translation. */
    locale?: ServerLocale | null;
    otpStore?: ProfileWhatsAppOtpStore;
}): Promise<WhatsAppSendOtpRouteResult> {
    if (!hasUsableWhatsAppOtpHashSecret()) {
        return {
            ok: false,
            error: 'internal',
            message: 'Отправка кода WhatsApp временно недоступна',
            details: { code: 'otp_secret_not_configured' },
            status: 503,
        };
    }

    return sendProfileWhatsAppOtp({
        supabase,
        phone,
        normalizePhone: normalizePhoneToE164,
        sendMessage: sendProfileOtpMessage,
        authTemplateName: getWhatsAppAuthTemplateName(),
        authTemplateLanguage: whatsAppOtpTemplateLanguage(locale),
        requireTemplate: true,
        otpStore: otpStore ?? createProfileWhatsAppOtpStore(createSupabaseAdminClient()),
        hashOtp: hashWhatsappOtp,
        reserveSend: (send) => reserveProfileOtpSend({ ...send, address }),
    });
}
