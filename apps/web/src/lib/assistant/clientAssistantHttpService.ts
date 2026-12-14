import type Anthropic from '@anthropic-ai/sdk';
import { after, type NextResponse } from 'next/server';
import { z } from 'zod';

import { accessCheckUnavailableResponse } from '@/lib/adminHttpAccess';
import { createErrorResponse, createSuccessResponse, featureDisabledResponse } from '@/lib/apiErrorHandler';
import type { DraftEvent } from '@/lib/assistant/assistantBookingEngine';
import { ASSISTANT_DEADLINE_MS, AssistantLoopError, questionCounts, runAssistantLoop, type LoopOutcome } from '@/lib/assistant/assistantChatService';
import { createAssistantClient } from '@/lib/assistant/assistantClient';
import { assistantModel } from '@/lib/assistant/assistantConfig';
import { errorCodeOf, isProviderCreditExhausted } from '@/lib/assistant/assistantHttpService';
import { sseFrame, type AssistantSseEvent } from '@/lib/assistant/assistantSse';
import { CLIENT_ASSISTANT_LIMITS, clientAssistantEnabled } from '@/lib/assistant/clientAssistantConfig';
import { cancelClientDraft, confirmClientDraft, type ClientDraftRpc } from '@/lib/assistant/clientAssistantDraftService';
import { clientAssistantText, serverClientAssistantRu as M } from '@/lib/assistant/clientAssistantMessages';
import { CLIENT_ASSISTANT_BOUND_MESSAGE, CLIENT_ASSISTANT_SYSTEM_PROMPT, clientAssistantContextMessage } from '@/lib/assistant/clientAssistantPrompt';
import {
    readClientAssistantSettings, readClientAssistantStatus, reserveClientMessage, setClientAssistantEnabled, settleClientMessage,
} from '@/lib/assistant/clientAssistantQuotaService';
import { CLIENT_ASSISTANT_TOOLS, executeClientTool, type ClientToolContext } from '@/lib/assistant/clientAssistantTools';
import { getBizContextForManagers } from '@/lib/authBiz';
import { BizAccessError } from '@/lib/authDiagnostics';
import { logError } from '@/lib/log';
import { readBranchWeekHours } from '@/lib/publicBranchHours';
import { readPublicBusinessPage, type PublicBusinessPageData } from '@/lib/publicBusinessPageData';
import { checkVerifiedUserRateLimits } from '@/lib/rateLimit';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import { resolveOptionalRequestUser, resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getRouteParam } from '@/lib/routeParams';
import { requestLocale } from '@/lib/serverMessages';
import { isBusinessOwner } from '@/lib/staffApplicationApprovalService';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * HTTP layer of the client booking chat «Записаться в чате» (docs/assistant/ASSISTANT.md §v3,
 * docs/api/BOOKING_AND_CATALOG.md):
 *   GET  /api/public/salons/[slug]/assistant                           {enabled, signed_in}: visibility only;
 *   POST /api/public/salons/[slug]/assistant/chat                      one client message, answered as SSE;
 *   POST /api/public/salons/[slug]/assistant/drafts/[id]/confirm       «Записаться»: the salon page's booking command;
 *   POST /api/public/salons/[slug]/assistant/drafts/[id]/cancel        «Изменить»;
 *   GET/POST /api/dashboard/client-assistant                           the owner's toggle and counter.
 * The salon always comes from the page slug, resolved here; the client from the session (cookie or the app's Bearer
 * token). The model never supplies either.
 */

export const CLIENT_CHAT_ROUTE = '/api/public/salons/[slug]/assistant/chat';
export const CLIENT_DRAFTS_ROUTE = '/api/public/salons/[slug]/assistant/drafts/[id]';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isResponse = (value: unknown): value is NextResponse => value instanceof Response;
const unavailable = () => featureDisabledResponse(M['server.clientAssistant.unavailable'], 'client_assistant_unavailable');
const notFound = () => createErrorResponse('client_assistant_not_found', M['server.clientAssistant.salonNotFound'], undefined, 404);
const authRequired = () => createErrorResponse('auth', M['server.clientAssistant.authRequired'], undefined, 401);

async function slugOf(context: unknown): Promise<string | null> {
    const slug = await getRouteParam(context, 'slug');
    return slug && SLUG.test(slug) ? slug : null;
}

/** The approved business of a slug (the anonymous client, as the salon page): its id, or null. Throws on a read error. */
async function businessIdOf(slug: string): Promise<string | null> {
    const { data, error } = await createSupabaseAnonClient().from('businesses').select('id').eq('slug', slug).eq('is_approved', true)
        .limit(1).maybeSingle();
    if (error) throw new Error('business read failed');
    return (data as { id?: string } | null)?.id ?? null;
}

// ------------------------------------------------------------------------------------------------ GET status

/**
 * GET /api/public/salons/[slug]/assistant → {enabled, signed_in}. Never an error the page has to handle: anything that
 * goes wrong reads as enabled:false, and the page shows exactly what it showed before.
 */
export async function runClientAssistantStatusHttp(req: Request, context: unknown): Promise<NextResponse> {
    const signedIn = (await resolveOptionalRequestUser(req)) !== null;
    const off = () => createSuccessResponse(undefined, { enabled: false, signed_in: signedIn });
    const slug = await slugOf(context);
    if (!slug || !clientAssistantEnabled()) return off();
    try {
        const bizId = await businessIdOf(slug);
        if (!bizId) return off();
        const status = await readClientAssistantStatus(getServiceClient(), bizId);
        return createSuccessResponse(undefined, { enabled: status?.available === true, signed_in: signedIn });
    } catch (error) {
        logError('ClientAssistant', 'Status check failed', { name: error instanceof Error ? error.name : typeof error });
        return off();
    }
}

// ------------------------------------------------------------------------------------------------ chat

const bodySchema = z.object({
    messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(20_000) })).min(1).max(60),
    locale: z.enum(['ru', 'ky', 'en']).optional(),
});

type ChatMessage = { role: 'user' | 'assistant'; content: string };

/** The last CLIENT_ASSISTANT_LIMITS.maxHistoryMessages earlier messages (cut, starting with a user turn) and the message. */
export function boundedClientConversation(messages: ChatMessage[]):
    { ok: true; messages: Anthropic.Beta.Messages.BetaMessageParam[] } | { ok: false; reason: 'invalid' | 'too_long' } {
    const last = messages[messages.length - 1];
    if (!last || last.role !== 'user') return { ok: false, reason: 'invalid' };
    const text = last.content.trim();
    if (!text) return { ok: false, reason: 'invalid' };
    if (text.length > CLIENT_ASSISTANT_LIMITS.maxMessageChars) return { ok: false, reason: 'too_long' };
    const history = messages.slice(0, -1)
        .slice(-CLIENT_ASSISTANT_LIMITS.maxHistoryMessages)
        .map((message) => ({ role: message.role, content: message.content.trim().slice(0, CLIENT_ASSISTANT_LIMITS.maxHistoryChars) }))
        .filter((message) => message.content.length > 0);
    while (history.length > 0 && history[0].role !== 'user') history.shift();
    return { ok: true, messages: [...history, { role: 'user', content: text }] };
}

function salonToday(tz: string): string {
    try {
        return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    } catch {
        return new Date().toISOString().slice(0, 10);
    }
}

/** What may be logged of a failure: the HTTP status and the Anthropic request id, never the error text. */
function errorFacts(error: unknown): { status: number | null; requestId: string | null } {
    const e = (error ?? {}) as { status?: unknown; requestID?: unknown };
    return { status: typeof e.status === 'number' ? e.status : null, requestId: typeof e.requestID === 'string' ? e.requestID : null };
}

const emptyOutcome = (model: string): LoopOutcome => ({
    stop: 'other', cutOff: false, maxTokens: false, textSent: false, toolRounds: 0, completedCalls: 0,
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, costMicroUsd: 0, model,
});

function keepAliveUntil(done: Promise<unknown>) {
    try {
        after(() => done);
    } catch {
        // Outside a request scope (tests): the stream itself awaits the work.
    }
}

/** Client chat frames: the owner chat's, with an empty `done` (the client never sees counters or tariffs). */
type ClientSseEvent = Exclude<AssistantSseEvent, { event: 'done' }> | { event: 'done'; data: Record<string, never> };
const frameOf = (frame: ClientSseEvent) => sseFrame(frame as AssistantSseEvent);

type SalonContext = { salon: PublicBusinessPageData; auth: { userId: string; db: ClientToolContext['db'] } };

/** The salon of the slug as its page shows it; 404 when there is none, 503 when it cannot take bookings or reads fail. */
async function resolveSalon(context: unknown): Promise<PublicBusinessPageData | NextResponse> {
    const slug = await slugOf(context);
    if (!slug) return notFound();
    let salon: PublicBusinessPageData | null;
    try {
        salon = await readPublicBusinessPage(createSupabaseAnonClient(), slug);
    } catch (error) {
        logError('ClientAssistant', 'Salon read failed', { name: error instanceof Error ? error.name : typeof error });
        return unavailable();
    }
    if (!salon) return notFound();
    if (!salon.bookable || salon.branches.length === 0) return unavailable();
    return salon;
}

async function resolveChatContext(req: Request, context: unknown): Promise<SalonContext | NextResponse> {
    const auth = await resolveRequestAuthContext(req, 'ClientAssistant');
    if (auth instanceof Response) return authRequired();
    const salon = await resolveSalon(context);
    if (isResponse(salon)) return salon;
    return { salon, auth: { userId: auth.user.id, db: auth.supabase as unknown as ClientToolContext['db'] } };
}

/** POST /api/public/salons/[slug]/assistant/chat {messages, locale?} → SSE delta / tool / draft / done / error. */
export async function runClientAssistantChatHttp(req: Request, context: unknown): Promise<Response> {
    if (!clientAssistantEnabled()) return unavailable();
    const ctx = await resolveChatContext(req, context);
    if (isResponse(ctx)) return ctx;
    const { salon } = ctx;
    const { userId } = ctx.auth;
    const bizId = salon.biz.id;

    const parsed = bodySchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) return createErrorResponse('validation', M['server.clientAssistant.invalidRequest'], undefined, 400);
    const conversation = boundedClientConversation(parsed.data.messages);
    if (!conversation.ok) {
        return createErrorResponse('validation',
            conversation.reason === 'too_long' ? M['server.clientAssistant.messageTooLong'] : M['server.clientAssistant.invalidRequest'],
            { max: CLIENT_ASSISTANT_LIMITS.maxMessageChars }, 400);
    }

    // Per client across every salon: 5 a minute and 20 a day.
    const limit = await checkVerifiedUserRateLimits(req, CLIENT_CHAT_ROUTE, userId, [
        { maxRequests: CLIENT_ASSISTANT_LIMITS.messagesPerMinute, windowMs: MINUTE },
        { maxRequests: CLIENT_ASSISTANT_LIMITS.messagesPerDay, windowMs: DAY },
    ]);
    if (!limit.success) {
        if (limit.unavailable) return createErrorResponse('service_unavailable', M['server.clientAssistant.limiterUnavailable'], undefined, 503);
        return createErrorResponse('client_assistant_rate_limited', M['server.clientAssistant.rateLimited'], { retryAfter: limit.retryAfter ?? 60 }, 429);
    }

    const admin = getServiceClient();
    const reserve = await reserveClientMessage(admin, bizId, userId);
    // Off, out of messages or out of money: one answer, no tariff words.
    if (reserve.kind !== 'allowed') return unavailable();
    const usageId = reserve.usageId;
    const model = assistantModel();
    const settle = (status: 'answered' | 'failed', errorCode: string | null, spent: LoopOutcome) => settleClientMessage(admin, {
        usageId, bizId, status, model: spent.model,
        inputTokens: spent.usage.inputTokens + spent.usage.cacheWriteTokens,
        outputTokens: spent.usage.outputTokens,
        cacheReadTokens: spent.usage.cacheReadTokens,
        costMicroUsd: spent.costMicroUsd,
        toolRounds: spent.toolRounds,
        errorCode,
    });

    let locale: ReportsLocale;
    let emitDraft: (draft: DraftEvent) => void = () => undefined;
    let toolContext: ClientToolContext;
    let tz: string;
    let today: string;
    try {
        locale = parsed.data.locale ?? await requestLocale();
        tz = salon.biz.tz || 'Asia/Bishkek';
        today = salonToday(tz);
        const branchHours = await readBranchWeekHours(bizId, salon.branches.map((branch) => branch.id), admin);
        toolContext = {
            salon, branchHours,
            anon: createSupabaseAnonClient() as unknown as ClientToolContext['anon'],
            db: ctx.auth.db,
            admin: admin as unknown as ClientToolContext['admin'],
            userId, locale, today, tz,
            drafts: { count: 0 },
            onDraft: (draft) => emitDraft(draft),
        };
    } catch (error) {
        await settle('failed', 'setup_failed', emptyOutcome(model));
        throw error;
    }

    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), ASSISTANT_DEADLINE_MS);
    const signal = AbortSignal.any([req.signal, deadline.signal]);
    const signals = { client: req.signal, deadline: deadline.signal };

    let finish: () => void = () => undefined;
    keepAliveUntil(new Promise<void>((resolve) => { finish = resolve; }));

    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
        async start(controller) {
            const emit = (frame: ClientSseEvent) => {
                try { controller.enqueue(encoder.encode(frameOf(frame))); } catch { /* the client went away */ }
            };
            const fail = (code: string, key: Parameters<typeof clientAssistantText>[1]) =>
                emit({ event: 'error', data: { code, message: clientAssistantText(locale, key) } });
            emitDraft = (draft) => emit({ event: 'draft', data: draft });
            const note = (outcome: LoopOutcome, key: 'server.clientAssistant.stream.refused' | 'server.clientAssistant.stream.tooBroad') =>
                emit({ event: 'delta', data: { text: (outcome.textSent ? '\n\n' : '') + clientAssistantText(locale, key) } });
            try {
                let outcome: LoopOutcome | null = null;
                let failure: AssistantLoopError | null = null;
                try {
                    outcome = await runAssistantLoop({
                        client: createAssistantClient(),
                        model,
                        messages: conversation.messages,
                        context: clientAssistantContextMessage({ today, tz, salonName: salon.biz.name ?? null, locale }),
                        executeTool: (name, input) => executeClientTool(toolContext, name, input),
                        tools: CLIENT_ASSISTANT_TOOLS,
                        system: CLIENT_ASSISTANT_SYSTEM_PROMPT,
                        boundMessage: CLIENT_ASSISTANT_BOUND_MESSAGE,
                        emit: (frame) => emit(frame.event === 'done' ? { event: 'done', data: {} } : frame),
                        signal,
                    });
                } catch (error) {
                    failure = error instanceof AssistantLoopError ? error : new AssistantLoopError(error, emptyOutcome(model));
                }

                if (outcome) {
                    if (!questionCounts(outcome, true)) {
                        await settle('failed', 'empty_answer', outcome);
                        fail('client_assistant_failed', 'server.clientAssistant.stream.failed');
                        return;
                    }
                    if (outcome.stop === 'refusal') note(outcome, 'server.clientAssistant.stream.refused');
                    else if (outcome.cutOff || !outcome.textSent) note(outcome, 'server.clientAssistant.stream.tooBroad');
                    await settle('answered', outcome.stop === 'refusal' ? 'refusal' : outcome.cutOff ? 'bounded' : null, outcome);
                    emit({ event: 'done', data: {} });
                    return;
                }

                const spent = failure!.partial;
                if (isProviderCreditExhausted(failure!.cause)) {
                    logError('ClientAssistant', 'Anthropic credits exhausted', { bizId, ...errorFacts(failure!.cause) });
                    await settle('failed', 'provider_credit_exhausted', spent);
                    fail('client_assistant_unavailable', 'server.clientAssistant.unavailable');
                    return;
                }
                const code = errorCodeOf(failure!.cause, signals);
                const counts = questionCounts(spent, false);
                if (code === 'deadline') {
                    note(spent, 'server.clientAssistant.stream.tooBroad');
                    await settle(counts ? 'answered' : 'failed', counts ? 'bounded' : 'deadline', spent);
                    if (counts) emit({ event: 'done', data: {} });
                    else fail('client_assistant_failed', 'server.clientAssistant.stream.failed');
                    return;
                }
                if (code !== 'client_aborted') logError('ClientAssistant', 'Client chat message failed', { bizId, code, ...errorFacts(failure!.cause) });
                await settle(counts ? 'answered' : 'failed', code, spent);
                if (counts) fail('client_assistant_interrupted', 'server.clientAssistant.stream.interrupted');
                else fail('client_assistant_failed', 'server.clientAssistant.stream.failed');
            } catch (error) {
                logError('ClientAssistant', 'Client chat stream handling failed', { bizId, ...errorFacts(error) });
                await settle('failed', 'stream_failed', emptyOutcome(model));
                fail('client_assistant_failed', 'server.clientAssistant.stream.failed');
            } finally {
                clearTimeout(timer);
                try { controller.close(); } catch { /* already closed */ }
                finish();
            }
        },
    });

    return new Response(body, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' },
    });
}

// ------------------------------------------------------------------------------------------------ drafts

type DraftScope = { bizId: string; clientId: string; draftId: string; admin: ReturnType<typeof getServiceClient> };

async function resolveDraftScope(req: Request, context: unknown): Promise<DraftScope | NextResponse> {
    if (!clientAssistantEnabled()) return unavailable();
    const auth = await resolveRequestAuthContext(req, 'ClientAssistantDraft');
    if (auth instanceof Response) return authRequired();
    const slug = await slugOf(context);
    if (!slug) return notFound();
    let bizId: string | null;
    try {
        bizId = await businessIdOf(slug);
    } catch {
        return unavailable();
    }
    if (!bizId) return notFound();
    const draftId = await getRouteParam(context, 'id');
    if (!draftId || !UUID.test(draftId)) return createErrorResponse('client_assistant_draft_not_found', M['server.clientAssistant.draft.notFound'], undefined, 404);
    const limit = await checkVerifiedUserRateLimits(req, CLIENT_DRAFTS_ROUTE, auth.user.id, [
        { maxRequests: CLIENT_ASSISTANT_LIMITS.draftActionsPerMinute, windowMs: MINUTE },
    ]);
    if (!limit.success) {
        if (limit.unavailable) return createErrorResponse('service_unavailable', M['server.clientAssistant.draft.unavailable'], undefined, 503);
        return createErrorResponse('rate_limit', M['server.clientAssistant.draft.rateLimited'], { retryAfter: limit.retryAfter ?? 60 }, 429);
    }
    const admin = getServiceClient();
    // The salon turned the chat off: its open cards can no longer be booked from here (the normal flow stays).
    const status = await readClientAssistantStatus(admin, bizId);
    if (!status?.enabled) return unavailable();
    return { bizId, clientId: auth.user.id, draftId, admin };
}

/** POST …/drafts/[id]/confirm → {ok, booking_id, already_confirmed}. Does not use the salon's message quota. */
export async function runClientDraftConfirmHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = await resolveDraftScope(req, context);
    if (isResponse(scope)) return scope;
    const result = await confirmClientDraft({
        admin: scope.admin as unknown as ClientDraftRpc, req, bizId: scope.bizId, clientId: scope.clientId, draftId: scope.draftId,
    });
    switch (result.kind) {
        case 'confirmed':
            return createSuccessResponse(undefined, { booking_id: result.bookingId, already_confirmed: result.already });
        case 'not_found':
            return createErrorResponse('client_assistant_draft_not_found', M['server.clientAssistant.draft.notFound'], undefined, 404);
        case 'expired':
            return createErrorResponse('client_assistant_draft_expired', M['server.clientAssistant.draft.expired'], undefined, 410);
        case 'cancelled':
            return createErrorResponse('client_assistant_draft_cancelled', M['server.clientAssistant.draft.cancelled'], undefined, 409);
        case 'busy':
            return createErrorResponse('client_assistant_draft_busy', M['server.clientAssistant.draft.busy'], undefined, 409);
        case 'slot_taken':
            return createErrorResponse('client_assistant_slot_taken', M['server.clientAssistant.draft.slotTaken'], undefined, 409);
        case 'booking_error':
            return result.response;
        case 'unavailable':
            return createErrorResponse('service_unavailable', M['server.clientAssistant.draft.unavailable'], undefined, 503);
    }
}

/** POST …/drafts/[id]/cancel → {ok, status}. */
export async function runClientDraftCancelHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = await resolveDraftScope(req, context);
    if (isResponse(scope)) return scope;
    const result = await cancelClientDraft({ admin: scope.admin as unknown as ClientDraftRpc, bizId: scope.bizId, clientId: scope.clientId, draftId: scope.draftId });
    switch (result.kind) {
        case 'cancelled':
        case 'expired':
            return createSuccessResponse(undefined, { status: result.kind });
        case 'confirmed':
            return createErrorResponse('client_assistant_draft_confirmed', M['server.clientAssistant.draft.alreadyConfirmed'], { booking_id: result.bookingId ?? null }, 409);
        case 'busy':
            return createErrorResponse('client_assistant_draft_busy', M['server.clientAssistant.draft.busy'], undefined, 409);
        case 'not_found':
            return createErrorResponse('client_assistant_draft_not_found', M['server.clientAssistant.draft.notFound'], undefined, 404);
        case 'unavailable':
            return createErrorResponse('service_unavailable', M['server.clientAssistant.draft.unavailable'], undefined, 503);
    }
}

// ------------------------------------------------------------------------------------------------ owner settings

type OwnerScope = { bizId: string; userId: string; admin: ReturnType<typeof getServiceClient> };

/** The settings page's permission: the business owner or a platform admin (as /api/dashboard/contact-settings). */
async function resolveOwner(): Promise<OwnerScope | NextResponse> {
    let manager: Awaited<ReturnType<typeof getBizContextForManagers>>;
    try {
        manager = await getBizContextForManagers();
    } catch (error) {
        if (error instanceof BizAccessError) {
            if (error.code === 'NOT_AUTHENTICATED') return createErrorResponse('auth', M['server.clientAssistant.authRequired'], undefined, 401);
            if (error.code === 'SERVICE_UNAVAILABLE') return accessCheckUnavailableResponse();
            return createErrorResponse('forbidden', M['server.clientAssistant.settings.forbidden'], undefined, 403);
        }
        throw error;
    }
    const admin = getServiceClient();
    let allowed: boolean;
    try {
        const [{ data: isSuper }, owner] = await Promise.all([
            manager.supabase.rpc('is_super_admin'),
            isBusinessOwner({ admin, userId: manager.userId, bizId: manager.bizId }),
        ]);
        allowed = isSuper === true || owner;
    } catch {
        return accessCheckUnavailableResponse();
    }
    if (!allowed) return createErrorResponse('forbidden', M['server.clientAssistant.settings.forbidden'], undefined, 403);
    return { bizId: manager.bizId, userId: manager.userId, admin };
}

function settingsResponse(result: Awaited<ReturnType<typeof readClientAssistantSettings>>): NextResponse {
    if (!result.ok) {
        return result.forbidden
            ? createErrorResponse('forbidden', M['server.clientAssistant.settings.forbidden'], undefined, 403)
            : createErrorResponse('service_unavailable', M['server.clientAssistant.settings.unavailable'], undefined, 503);
    }
    return createSuccessResponse(undefined, { deployment_enabled: clientAssistantEnabled(), ...result.data });
}

/** GET /api/dashboard/client-assistant → {deployment_enabled, enabled, available, used, quota, plan_code, resets_at, exhausted_reason} */
export async function runClientAssistantSettingsReadHttp(): Promise<NextResponse> {
    const scope = await resolveOwner();
    if (isResponse(scope)) return scope;
    return settingsResponse(await readClientAssistantSettings(scope.admin, scope.bizId, scope.userId));
}

const toggleSchema = z.object({ enabled: z.boolean() }).strict();

/** POST /api/dashboard/client-assistant {enabled} → the same body as GET. */
export async function runClientAssistantSettingsWriteHttp(req: Request): Promise<NextResponse> {
    const scope = await resolveOwner();
    if (isResponse(scope)) return scope;
    const parsed = toggleSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) return createErrorResponse('validation', M['server.clientAssistant.settings.invalid'], undefined, 400);
    return settingsResponse(await setClientAssistantEnabled(scope.admin, scope.bizId, scope.userId, parsed.data.enabled));
}
