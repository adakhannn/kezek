import crypto from 'crypto';

import { publicErrorMessage } from '@/lib/apiErrorHandler';
import {
    getWhatsAppAuthTemplateName,
    getWhatsAppOtpTemplateComponentsJson,
    getWhatsAppOtpTemplateType,
    hasUsableWhatsAppOtpHashSecret,
} from '@/lib/env';
import { logDebug, logError, logWarn } from '@/lib/log';
import { MOBILE_CODE_CHALLENGE_RE } from '@/lib/mobileExchangeService';
import type { ServerLocale } from '@/lib/serverMessages';
import type { DbTableClient } from '@/lib/supabaseTypes';
import { trackWhatsAppMobileMetric } from '@/lib/whatsAppMobileMetricsService';
import { mapWhatsAppProviderError } from '@/lib/whatsAppMobileProviderErrorMapping';
import { hashWhatsappOtp, hashWhatsappPhone } from '@/lib/whatsAppOtpHash';
import {
    normalizeWhatsAppOtpPhone,
    reserveWhatsAppOtpSend,
    whatsAppOtpDenialFields,
    whatsAppOtpPhoneRefusal,
} from '@/lib/whatsAppOtpLimits';
import { sendWhatsAppOtpTemplate, whatsAppOtpTemplateLanguage } from '@/lib/whatsAppOtpTemplate';

type AdminLike = DbTableClient;

type Failure = {
    ok: false;
    status: number;
    error: string;
    message: string;
    details?: Record<string, unknown>;
};

type Success = {
    ok: true;
    payload: {
        attemptId: string;
        maskedDestination: string;
        expiresAt: string;
    };
};

export type WhatsAppMobileStartRouteResult = Failure | Success;

const OTP_LENGTH = 6;
const OTP_TTL_MS = 5 * 60 * 1000;

function now() {
    return Date.now();
}

function maskPhoneE164(phoneE164: string) {
    const digits = phoneE164.replace(/\D/g, '');
    if (digits.length <= 4) {
        return `+${digits}`;
    }
    const last4 = digits.slice(-4);
    return `+${'*'.repeat(Math.max(0, digits.length - 4))}${last4}`;
}

function generateOtpCode() {
    const min = 10 ** (OTP_LENGTH - 1);
    const max = 10 ** OTP_LENGTH - 1;
    return String(crypto.randomInt(min, max + 1));
}

function deepReplaceOtpToken(value: unknown, otpCode: string): unknown {
    if (typeof value === 'string') {
        return value.replaceAll('{{OTP_CODE}}', otpCode);
    }

    if (Array.isArray(value)) {
        return value.map((item) => deepReplaceOtpToken(item, otpCode));
    }

    if (value && typeof value === 'object') {
        const output: Record<string, unknown> = {};
        for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
            output[key] = deepReplaceOtpToken(nested, otpCode);
        }
        return output;
    }

    return value;
}

function getDefaultTemplateComponents(otpCode: string) {
    return [
        {
            type: 'body',
            parameters: [{ type: 'text', text: otpCode }],
        },
    ];
}

function buildOtpTemplateComponents(otpCode: string): Array<Record<string, unknown>> {
    const componentsJson = getWhatsAppOtpTemplateComponentsJson();
    if (!componentsJson) {
        return getDefaultTemplateComponents(otpCode);
    }

    try {
        const parsed = JSON.parse(componentsJson) as unknown;
        if (!Array.isArray(parsed)) {
            throw new Error('WHATSAPP_OTP_TEMPLATE_COMPONENTS_JSON must be a JSON array');
        }

        const replaced = deepReplaceOtpToken(parsed, otpCode);
        if (!Array.isArray(replaced)) {
            throw new Error('WHATSAPP_OTP_TEMPLATE_COMPONENTS_JSON replacement produced invalid shape');
        }

        return replaced as Array<Record<string, unknown>>;
    } catch (error) {
        logWarn('WhatsAppMobileStart', 'Invalid WHATSAPP_OTP_TEMPLATE_COMPONENTS_JSON, fallback to default', {
            reason: error instanceof Error ? error.message : String(error),
        });
        return getDefaultTemplateComponents(otpCode);
    }
}

async function insertOtpAttempt({
    admin,
    phone,
    phoneMasked,
    phoneHash,
    otpHash,
    expiresAtIso,
    codeChallenge,
}: {
    admin: AdminLike;
    phone: string;
    phoneMasked: string;
    phoneHash: string;
    otpHash: string;
    expiresAtIso: string;
    codeChallenge: string;
}) {
    const { data, error } = await admin
        .from('whatsapp_otp_codes')
        .insert({
            phone,
            code_challenge: codeChallenge,
            phone_masked: phoneMasked,
            phone_hash: phoneHash,
            // Only the HMAC is stored (20261201090100); the code itself goes to WhatsApp and nowhere else.
            otp_hash: otpHash,
            status: 'pending',
            expires_at: expiresAtIso,
            consumed_at: null,
            failed_attempts: 0,
            locked_until: null,
        })
        .select('id, expires_at')
        .single();

    if (error || !data) {
        throw new Error(error?.message || 'Не удалось создать OTP попытку');
    }

    return data;
}

export async function runWhatsAppMobileStartRoute({
    admin,
    phone,
    codeChallenge,
    address,
    locale = null,
}: {
    admin: AdminLike;
    phone?: string | null;
    codeChallenge: string;
    /** The trusted client address: one address gets only a part of the service's codes. */
    address?: string;
    /** The language of the sign-in screen; null = not known, the default translation. */
    locale?: ServerLocale | null;
}): Promise<WhatsAppMobileStartRouteResult> {
    if (!hasUsableWhatsAppOtpHashSecret()) {
        logError('WhatsAppMobileAuth', 'WHATSAPP_OTP_HASH_SECRET is not configured');
        return {
            ok: false,
            status: 503,
            error: 'service_unavailable',
            message: 'Вход через WhatsApp временно недоступен',
            details: { code: 'otp_secret_not_configured' },
        };
    }
    if (!MOBILE_CODE_CHALLENGE_RE.test(codeChallenge)) {
        return { ok: false, status: 400, error: 'validation', message: 'Начните вход заново.' };
    }
    if (!phone?.trim()) {
        return {
            ok: false,
            status: 400,
            error: 'validation',
            message: 'Необходимо указать номер телефона',
        };
    }

    // Plausible E.164 and a country that may receive codes (WHATSAPP_OTP_ALLOWED_COUNTRY_CODES).
    const normalizedPhone = normalizeWhatsAppOtpPhone(phone);
    if (!normalizedPhone.ok) {
        return { ok: false, ...whatsAppOtpPhoneRefusal(normalizedPhone.reason) };
    }
    const phoneE164 = normalizedPhone.phone;

    const authTemplateName = getWhatsAppAuthTemplateName();
    let templateLanguage = whatsAppOtpTemplateLanguage(locale);
    const templateType = getWhatsAppOtpTemplateType();
    if (!authTemplateName) {
        return {
            ok: false,
            status: 503,
            error: 'service_unavailable',
            message: 'WhatsApp OTP шаблон не настроен',
        };
    }

    // The shared limits (phone, wrong codes, address, the service's daily cap) right before any write or send.
    const denial = await reserveWhatsAppOtpSend({ phone: phoneE164, address });
    if (denial) {
        logDebug('WhatsAppMobileStart', 'OTP send refused by a limit', { reason: denial.reason });
        return { ok: false, ...whatsAppOtpDenialFields(denial) };
    }

    const otpCode = generateOtpCode();
    const templateComponents = buildOtpTemplateComponents(otpCode);
    const otpHash = hashWhatsappOtp(otpCode);
    const phoneHash = hashWhatsappPhone(phoneE164);
    const phoneMasked = maskPhoneE164(phoneE164);
    const expiresAt = new Date(now() + OTP_TTL_MS).toISOString();

    let attempt: { id: string; expires_at: string };
    try {
        attempt = await insertOtpAttempt({
            admin,
            phone: phoneE164,
            phoneMasked,
            phoneHash,
            otpHash,
            expiresAtIso: expiresAt,
            codeChallenge,
        });
        await trackWhatsAppMobileMetric('mobile_whatsapp_login_started', {
            attemptId: attempt.id,
            phoneHash,
            metadata: { flow: 'mobile_start' },
        });
        logDebug('WhatsAppMobileStart', 'OTP attempt created', {
            attemptId: attempt.id,
            phoneMasked,
            expiresAt: attempt.expires_at,
        });
    } catch (error) {
        logError('WhatsAppMobileStart', 'Failed to create the OTP attempt', error);
        await trackWhatsAppMobileMetric('mobile_whatsapp_login_failed', {
            phoneHash,
            metadata: {
                stage: 'attempt_insert',
                reason: error instanceof Error ? error.message : String(error),
            },
        });
        return {
            ok: false,
            status: 500,
            error: 'internal',
            message: publicErrorMessage(error, 'Не удалось создать OTP попытку'),
        };
    }

    try {
        templateLanguage = await sendWhatsAppOtpTemplate({
            to: phoneE164,
            text: `Ваш код входа: ${otpCode}`,
            template: {
                name: authTemplateName,
                language: templateLanguage,
                components: templateComponents,
            },
        }, 'login');
    } catch (error) {
        await admin
            .from('whatsapp_otp_codes')
            .update({
                used_at: new Date().toISOString(),
                consumed_at: new Date().toISOString(),
                status: 'failed',
            })
            .eq('id', attempt.id);
        const mapped = mapWhatsAppProviderError(error);
        await trackWhatsAppMobileMetric('mobile_whatsapp_login_failed', {
            attemptId: attempt.id,
            phoneHash,
            metadata: {
                stage: 'provider_send',
                error: mapped.error,
                status: mapped.status,
            },
        });
        logWarn('WhatsAppMobileStart', 'Provider send failed', {
            attemptId: attempt.id,
            phoneMasked,
            error: mapped.error,
            status: mapped.status,
        });
        return {
            ok: false,
            status: mapped.status,
            error: mapped.error,
            message: mapped.message,
            details: mapped.details,
        };
    }

    await trackWhatsAppMobileMetric('mobile_whatsapp_otp_sent', {
        attemptId: attempt.id,
        phoneHash,
        metadata: {
            template: authTemplateName,
            language: templateLanguage,
            templateType,
        },
    });
    logDebug('WhatsAppMobileStart', 'OTP sent', {
        attemptId: attempt.id,
        phoneMasked,
    });

    return {
        ok: true,
        payload: {
            attemptId: attempt.id,
            maskedDestination: phoneMasked,
            expiresAt: attempt.expires_at,
        },
    };
}
