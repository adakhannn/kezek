import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';
import {
    buildWhatsAppMobileIdempotencyKey,
    readWhatsAppMobileIdempotency,
    writeWhatsAppMobileIdempotency,
} from '@/lib/whatsAppMobileAuthIdempotency';
import { runWhatsAppMobileVerifyRoute, type WhatsAppMobileVerifyRouteResult } from '@/lib/whatsAppMobileVerifyRouteService';

type VerifyBody = {
    attemptId?: string;
    code?: string;
    phone?: string;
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

export async function runWhatsAppMobileVerifyHttp(req: Request): Promise<NextResponse> {
    let body: VerifyBody = {};
    try {
        body = (await req.json()) as VerifyBody;
    } catch {
        return createErrorResponse('validation', 'Неверный формат JSON', undefined, 400);
    }

    // Wrong codes are counted per attempt in the database (5) and per phone in the shared limiter
    // (whatsAppOtpLimits: 15 a day, then a 24-hour block); the route's limiter covers the client address.
    const idempotencyHeader = req.headers.get('x-idempotency-key')?.trim();
    const replay = validateReplayWindow(req.headers);
    if (!replay.ok) {
        return createErrorResponse('validation', replay.message, undefined, 400);
    }
    const idempotencyKey = idempotencyHeader
        ? buildWhatsAppMobileIdempotencyKey([
              'whatsapp-mobile-verify',
              body.attemptId ?? '',
              body.code ?? '',
              idempotencyHeader,
          ])
        : '';

    if (idempotencyKey) {
        const cached = readWhatsAppMobileIdempotency<WhatsAppMobileVerifyRouteResult>(idempotencyKey);
        if (cached?.ok) {
            return createSuccessResponse(cached.payload);
        }
    }

    const result = await runWhatsAppMobileVerifyRoute({
        admin: createSupabaseAdminClient(),
        attemptId: body.attemptId,
        code: body.code,
        phone: body.phone,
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
