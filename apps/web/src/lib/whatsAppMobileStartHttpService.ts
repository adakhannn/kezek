import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { isSupabaseServiceRoleConfigured } from '@/lib/env';
import { logWarn } from '@/lib/log';
import { MOBILE_CODE_CHALLENGE_RE } from '@/lib/mobileExchangeService';
import { getTrustedRateLimitIdentifier } from '@/lib/rateLimit';
import { knownRequestLocale } from '@/lib/serverMessages';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';
import {
    buildWhatsAppMobileIdempotencyKey,
    readWhatsAppMobileIdempotency,
    writeWhatsAppMobileIdempotency,
} from '@/lib/whatsAppMobileAuthIdempotency';
import { runWhatsAppMobileStartRoute, type WhatsAppMobileStartRouteResult } from '@/lib/whatsAppMobileStartRouteService';

type StartBody = {
    phone?: string;
    codeChallenge?: string;
};

function validateReplayWindow(headers: Headers) {
    const tsHeader = headers.get('x-client-timestamp');
    if (!tsHeader) return { ok: true as const };

    const ts = Number(tsHeader);
    if (!Number.isFinite(ts)) {
        return { ok: false as const, message: 'Неверный x-client-timestamp' };
    }

    const delta = Math.abs(Date.now() - ts);
    if (delta > 5 * 60 * 1000) {
        return { ok: false as const, message: 'Запрос устарел. Повторите попытку.' };
    }

    return { ok: true as const };
}

export async function runWhatsAppMobileStartHttp(req: Request): Promise<NextResponse> {
    let body: StartBody = {};
    try {
        body = (await req.json()) as StartBody;
    } catch {
        return createErrorResponse('validation', 'Неверный формат JSON', undefined, 400);
    }

    if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.codeChallenge !== 'string' || !MOBILE_CODE_CHALLENGE_RE.test(body.codeChallenge)) {
        return createErrorResponse('validation', 'Обновите приложение и начните вход заново.', undefined, 400);
    }
    // The limits of the codes (phone, address and the whole service, a day) are charged by the start service
    // in the shared limiter (whatsAppOtpLimits), after the phone is validated; the route's own limiter counts
    // the requests of an address.
    const idempotencyHeader = req.headers.get('x-idempotency-key')?.trim();
    const replay = validateReplayWindow(req.headers);
    if (!replay.ok) {
        return createErrorResponse('validation', replay.message, undefined, 400);
    }
    const idempotencyKey = idempotencyHeader
        ? buildWhatsAppMobileIdempotencyKey(['whatsapp-mobile-start', body.phone ?? '', body.codeChallenge, idempotencyHeader])
        : '';

    if (idempotencyKey) {
        const cached = readWhatsAppMobileIdempotency<WhatsAppMobileStartRouteResult>(idempotencyKey);
        if (cached?.ok) {
            return createSuccessResponse(cached.payload);
        }
    }

    if (!isSupabaseServiceRoleConfigured()) {
        logWarn('WhatsAppMobileStart', 'WhatsApp auth start unavailable because service role key is not configured');
        return createErrorResponse(
            'service_unavailable',
            'Вход через WhatsApp временно недоступен. Попробуйте другой способ входа или повторите позже.',
            undefined,
            503,
        );
    }

    const result = await runWhatsAppMobileStartRoute({
        admin: createSupabaseAdminClient(),
        phone: body.phone,
        codeChallenge: body.codeChallenge,
        address: getTrustedRateLimitIdentifier(req),
        locale: await knownRequestLocale(),
    });

    if (!result.ok) {
        const response = createErrorResponse(result.error, result.message, result.details, result.status);
        const retryAfter = result.details?.retryAfter;
        if (typeof retryAfter === 'number') response.headers.set('Retry-After', String(retryAfter));
        return response;
    }

    if (idempotencyKey) {
        writeWhatsAppMobileIdempotency(idempotencyKey, result);
    }

    return createSuccessResponse(result.payload);
}
