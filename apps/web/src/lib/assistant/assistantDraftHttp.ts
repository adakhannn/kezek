import type { NextResponse } from 'next/server';
import { z } from 'zod';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { accessCheckUnavailableResponse } from '@/lib/adminHttpAccess';
import { createErrorResponse, createSuccessResponse, featureDisabledResponse } from '@/lib/apiErrorHandler';
import { cabinetAssistantEnabled } from '@/lib/assistant/assistantConfig';
import {
    cancelAssistantDraft, confirmAssistantDraft, normalizeClientName, normalizeContactPhone, type DraftContact, type DraftRpc,
} from '@/lib/assistant/assistantDraftService';
import { serverAssistantRu as M } from '@/lib/assistant/assistantMessages';
import { readAssistantQuota } from '@/lib/assistant/assistantQuotaService';
import { businessMismatchResponse } from '@/lib/assistant/requestedBusiness';
import { getBizContextForManagers } from '@/lib/authBiz';
import { BizAccessError } from '@/lib/authDiagnostics';
import type { BookingRequestSupabasePort } from '@/lib/bookingRequestService';
import { checkVerifiedPrincipalRateLimit } from '@/lib/rateLimit';
import { getRouteParam } from '@/lib/routeParams';
import { sectionDenial } from '@/lib/sections/businessSections';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * POST /api/dashboard/assistant/drafts/[id]/confirm and …/cancel (docs/api/BUSINESS_WORKFLOWS.md): the human's answer to
 * a booking draft card. Same people as the chat (owner, admin, manager of the current business, cookie or Bearer); the
 * draft must be theirs and this business's (otherwise 404). Neither counts against the question quota; both share a
 * per-person budget of 20 a minute.
 */

export const ASSISTANT_DRAFTS_ROUTE = '/api/dashboard/assistant/drafts';
const DRAFT_LIMIT = { maxRequests: 20, windowMs: 60_000 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Scope = { bizId: string; userId: string; draftId: string; admin: ReturnType<typeof getServiceClient> };

async function resolveScope(req: Request, context: unknown): Promise<Scope | NextResponse> {
    if (!cabinetAssistantEnabled()) return featureDisabledResponse(M['server.assistant.unavailable'], 'assistant_unavailable');
    let manager: Awaited<ReturnType<typeof getBizContextForManagers>>;
    try {
        manager = await getBizContextForManagers();
    } catch (error) {
        if (error instanceof BizAccessError) {
            if (error.code === 'NOT_AUTHENTICATED') return createErrorResponse('auth', serverCommonRu['server.common.authRequired'], undefined, 401);
            if (error.code === 'SERVICE_UNAVAILABLE') return accessCheckUnavailableResponse();
            return createErrorResponse('forbidden', M['server.assistant.forbidden'], undefined, 403);
        }
        throw error;
    }
    const mismatch = businessMismatchResponse(req, manager.bizId);
    if (mismatch) return mismatch;
    const draftId = await getRouteParam(context, 'id');
    if (!draftId || !UUID.test(draftId)) return createErrorResponse('assistant_draft_not_found', M['server.assistant.draft.notFound'], undefined, 404);
    const limit = await checkVerifiedPrincipalRateLimit(req, ASSISTANT_DRAFTS_ROUTE, { userId: manager.userId, bizId: manager.bizId }, DRAFT_LIMIT);
    if (!limit.success) {
        if (limit.unavailable) return createErrorResponse('service_unavailable', M['server.assistant.draft.unavailable'], undefined, 503);
        return createErrorResponse('rate_limit', M['server.assistant.draft.rateLimited'], { retryAfter: limit.retryAfter ?? 60 }, 429);
    }
    return { bizId: manager.bizId, userId: manager.userId, draftId, admin: getServiceClient() };
}

const confirmSchema = z.object({
    client_phone: z.string().max(32).optional(),
    /** A new client's full name as the human confirmed it on the card (the booking gets this, not the model's text). */
    client_name: z.string().max(200).optional(),
}).strict();

async function readBody(req: Request): Promise<unknown> {
    const text = await req.text().catch(() => '');
    if (!text.trim()) return {};
    try {
        return JSON.parse(text);
    } catch {
        return undefined;
    }
}

const isResponse = (value: unknown): value is NextResponse => value instanceof Response;

/** POST /api/dashboard/assistant/drafts/[id]/confirm {client_phone?, client_name?} → {ok, booking_id} */
export async function runAssistantDraftConfirmHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = await resolveScope(req, context);
    if (isResponse(scope)) return scope;
    // Switched off by the owner (docs/BUSINESS_SECTIONS.md): the assistant books nothing more; dropping a draft still works.
    const off = await sectionDenial(scope.admin, scope.bizId, 'assistant');
    if (off) return off;
    const parsed = confirmSchema.safeParse(await readBody(req));
    if (!parsed.success) return createErrorResponse('validation', M['server.assistant.draft.invalidRequest'], undefined, 400);
    let contact: DraftContact | null = null;
    if (parsed.data.client_phone !== undefined && parsed.data.client_phone.trim()) {
        const phone = normalizeContactPhone(parsed.data.client_phone);
        if (!phone) return createErrorResponse('assistant_phone_invalid', M['server.assistant.draft.phoneInvalid'], undefined, 400);
        let name: string | null = null;
        if (parsed.data.client_name !== undefined) {
            name = normalizeClientName(parsed.data.client_name);
            if (!name) return createErrorResponse('assistant_name_invalid', M['server.assistant.draft.nameInvalid'], undefined, 400);
        }
        contact = { phone, name };
    }
    // The plan may have lost the assistant since the draft was made (cheap: one read, no quota spent).
    const quota = await readAssistantQuota(scope.admin, scope.bizId, scope.userId);
    if (!quota.ok) {
        return quota.forbidden
            ? createErrorResponse('forbidden', M['server.assistant.forbidden'], undefined, 403)
            : createErrorResponse('service_unavailable', M['server.assistant.draft.unavailable'], undefined, 503);
    }
    if (!quota.data.enabled) return featureDisabledResponse(M['server.assistant.unavailable'], 'assistant_unavailable');

    const result = await confirmAssistantDraft({
        admin: scope.admin as unknown as DraftRpc & BookingRequestSupabasePort,
        bizId: scope.bizId, userId: scope.userId, draftId: scope.draftId, contact,
    });
    switch (result.kind) {
        case 'confirmed':
            return createSuccessResponse(undefined, { booking_id: result.bookingId, already_confirmed: result.already });
        case 'not_found':
            return createErrorResponse('assistant_draft_not_found', M['server.assistant.draft.notFound'], undefined, 404);
        case 'expired':
            return createErrorResponse('assistant_draft_expired', M['server.assistant.draft.expired'], undefined, 410);
        case 'cancelled':
            return createErrorResponse('assistant_draft_cancelled', M['server.assistant.draft.cancelled'], undefined, 409);
        case 'busy':
            return createErrorResponse('assistant_draft_busy', M['server.assistant.draft.busy'], undefined, 409);
        case 'phone_required':
            return createErrorResponse('assistant_phone_required', M['server.assistant.draft.phoneRequired'], undefined, 400);
        case 'name_required':
            return createErrorResponse('assistant_name_invalid', M['server.assistant.draft.nameInvalid'], undefined, 400);
        case 'slot_taken':
            return createErrorResponse('assistant_slot_taken', M['server.assistant.draft.slotTaken'], undefined, 409);
        case 'booking_error':
            return result.response as NextResponse;
        case 'unavailable':
            return createErrorResponse('service_unavailable', M['server.assistant.draft.unavailable'], undefined, 503);
    }
}

/** POST /api/dashboard/assistant/drafts/[id]/cancel → {ok, status} */
export async function runAssistantDraftCancelHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = await resolveScope(req, context);
    if (isResponse(scope)) return scope;
    const result = await cancelAssistantDraft({ admin: scope.admin as unknown as DraftRpc, bizId: scope.bizId, userId: scope.userId, draftId: scope.draftId });
    switch (result.kind) {
        case 'cancelled':
        case 'expired':
            // Either way the draft can no longer be booked: what the card needed.
            return createSuccessResponse(undefined, { status: result.kind });
        case 'confirmed':
            return createErrorResponse('assistant_draft_confirmed', M['server.assistant.draft.alreadyConfirmed'], { booking_id: result.bookingId ?? null }, 409);
        case 'busy':
            return createErrorResponse('assistant_draft_busy', M['server.assistant.draft.busy'], undefined, 409);
        case 'not_found':
            return createErrorResponse('assistant_draft_not_found', M['server.assistant.draft.notFound'], undefined, 404);
        case 'unavailable':
            return createErrorResponse('service_unavailable', M['server.assistant.draft.unavailable'], undefined, 503);
    }
}
