import {
    getWhatsAppAuthTemplateLanguage,
    getWhatsAppAuthTemplateName,
    hasUsableWhatsAppOtpHashSecret,
} from '@/lib/env';
import { createProfileWhatsAppOtpStore, type ProfileWhatsAppOtpStore } from '@/lib/profileWhatsAppOtpStore';
import { normalizePhoneToE164 } from '@/lib/senders/sms';
import { sendWhatsApp } from '@/lib/senders/whatsapp';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';
import { hashWhatsappOtp } from '@/lib/whatsAppOtpHash';
import { normalizeWhatsAppOtpPhone, reserveWhatsAppOtpSend, whatsAppOtpDenialFields, whatsAppOtpPhoneRefusal } from '@/lib/whatsAppOtpLimits';
import {
    type WhatsAppSendOtpResult as SendResult,
    sendProfileWhatsAppOtp,
    type WhatsAppSendOtpResult,
    type WhatsAppSendOtpSupabaseLike,
} from '@/lib/whatsAppSendOtpService';

export type WhatsAppSendOtpRouteResult = WhatsAppSendOtpResult;

/** Profile linking sends codes only to allowed countries, within the phone, account and service limits. */
export async function reserveProfileOtpSend({ phone, userId }: { phone: string; userId: string }): Promise<Extract<SendResult, { ok: false }> | null> {
    const allowed = normalizeWhatsAppOtpPhone(phone);
    if (!allowed.ok) {
        const refusal = whatsAppOtpPhoneRefusal(allowed.reason);
        return { ok: false, error: 'validation', message: refusal.message, details: refusal.details, status: refusal.status };
    }
    const denial = await reserveWhatsAppOtpSend({ phone: allowed.phone, accountId: userId });
    if (!denial) return null;
    const fields = whatsAppOtpDenialFields(denial);
    return { ok: false, error: fields.error === 'service_unavailable' ? 'service_unavailable' : 'rate_limit', message: fields.message, details: fields.details, status: fields.status };
}

export async function runWhatsAppSendOtpRoute({
    supabase,
    phone,
    otpStore,
}: {
    supabase: WhatsAppSendOtpSupabaseLike;
    phone?: string;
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
        sendMessage: sendWhatsApp,
        authTemplateName: getWhatsAppAuthTemplateName(),
        authTemplateLanguage: getWhatsAppAuthTemplateLanguage(),
        requireTemplate: true,
        otpStore: otpStore ?? createProfileWhatsAppOtpStore(createSupabaseAdminClient()),
        hashOtp: hashWhatsappOtp,
        reserveSend: reserveProfileOtpSend,
    });
}
