import { createHash, randomBytes } from 'node:crypto';

import type Anthropic from '@anthropic-ai/sdk';
import { salonToday } from '@shared-client/salonToday';
import { normalizePhoneE164 } from '@shared-client/validation';
import { after, type NextResponse } from 'next/server';
import { z } from 'zod';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { accessCheckUnavailableResponse } from '@/lib/adminHttpAccess';
import { createErrorResponse, createSuccessResponse, featureDisabledResponse } from '@/lib/apiErrorHandler';
import type { DraftEvent } from '@/lib/assistant/assistantBookingEngine';
import { ASSISTANT_DEADLINE_MS, AssistantLoopError, questionCounts, runAssistantLoop, type LoopOutcome } from '@/lib/assistant/assistantChatService';
import { createAssistantClient } from '@/lib/assistant/assistantClient';
import { errorCodeOf, isProviderCreditExhausted } from '@/lib/assistant/assistantHttpService';
import { sseFrame, type AssistantSseEvent, type BookingsEvent } from '@/lib/assistant/assistantSse';
import { CLIENT_ASSISTANT_LIMITS, clientAssistantEnabled, clientAssistantModel } from '@/lib/assistant/clientAssistantConfig';
import { adoptGuestDraft, cancelClientDraft, confirmClientDraft, type ClientDraftRpc } from '@/lib/assistant/clientAssistantDraftService';
import { clientAssistantText, serverClientAssistantRu as M } from '@/lib/assistant/clientAssistantMessages';
import { CLIENT_ASSISTANT_BOUND_MESSAGE, CLIENT_ASSISTANT_SYSTEM_PROMPT, clientAssistantContextMessage } from '@/lib/assistant/clientAssistantPrompt';
import {
    readClientAssistantSettings, readClientAssistantStatus, reserveClientMessage, setClientAssistantEnabled, settleClientMessage,
    type ChatClient, type RefusalReason,
} from '@/lib/assistant/clientAssistantQuotaService';
import { CLIENT_ASSISTANT_TOOLS, executeClientTool, type ClientToolContext } from '@/lib/assistant/clientAssistantTools';
import { businessMismatchResponse } from '@/lib/assistant/requestedBusiness';
import { getBizContextForManagers } from '@/lib/authBiz';
import { BizAccessError } from '@/lib/authDiagnostics';
import type { ChatSettings } from '@/lib/bookingChat/settings';
import { readStaffChatStatus, readStaffChatSwitch, setStaffChatEnabled } from '@/lib/clientChat/clientChatService';
import { logError } from '@/lib/log';
import { readBranchWeekHours } from '@/lib/publicBranchHours';
import { readPublicBusinessPage, type PublicBusinessPageData } from '@/lib/publicBusinessPageData';
import { checkRateLimit, checkVerifiedUserRateLimits } from '@/lib/rateLimit';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import { resolveOptionalRequestUser, resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getRouteParam } from '@/lib/routeParams';
import { readClosuresAhead } from '@/lib/scheduling/branchClosuresPublic';
import { requestLocale } from '@/lib/serverMessages';
import { isBusinessOwner } from '@/lib/staffApplicationApprovalService';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';
import { readTelegramBusinessUrl, readTelegramSettings, setTelegramEnabled } from '@/lib/telegramAssistant/settings';
import { readWhatsAppSalonUrl, readWhatsAppSettings, setWhatsAppEnabled } from '@/lib/whatsappAssistant/settings';

/**
 * HTTP layer of the client booking chat «Записаться в чате» (docs/assistant/ASSISTANT.md §v3,
 * docs/api/BOOKING_AND_CATALOG.md):
 *   GET  /api/public/salons/[slug]/assistant                           {enabled, viewer}: visibility only;
 *   POST /api/public/salons/[slug]/assistant/chat                      one client message, answered as SSE;
 *   POST /api/public/salons/[slug]/assistant/drafts/[id]/confirm       «Записаться»: the salon page's booking command;
 *   POST /api/public/salons/[slug]/assistant/drafts/[id]/cancel        «Изменить»;
 *   GET/POST /api/dashboard/client-assistant                           the owner's toggle and counter.
 * The salon always comes from the page slug, resolved here; the client from the session (cookie or the app's Bearer
 * token), or, for a visitor without an account, from the X-Kezek-Chat-Guest token the status GET gave this tab: a guest
 * chats and gets drafts, and only a signed-in client confirms one. The model never supplies either.
 */

export const CLIENT_CHAT_ROUTE = '/api/public/salons/[slug]/assistant/chat';
export const CLIENT_DRAFTS_ROUTE = '/api/public/salons/[slug]/assistant/drafts/[id]';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The guest token of a tab or app run (64 hex characters from the status GET); a signed-in client sends it on confirm. */
export const CHAT_GUEST_HEADER = 'x-kezek-chat-guest';

function guestHashOf(req: Request): string | null {
    const token = req.headers.get(CHAT_GUEST_HEADER);
    return token && /^[0-9a-f]{64}$/.test(token) ? createHash('sha256').update(`kezek.clientChatGuest:${token}`, 'utf8').digest('hex') : null;
}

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
    return (await businessOf(slug))?.id ?? null;
}

async function businessOf(slug: string): Promise<{ id: string; name: string } | null> {
    const { data, error } = await createSupabaseAnonClient().from('businesses').select('id,name').eq('slug', slug).eq('is_approved', true)
        .limit(1).maybeSingle();
    if (error) throw new Error('business read failed');
    const row = data as { id?: string; name?: string | null } | null;
    return row?.id ? { id: row.id, name: row.name ?? '' } : null;
}

// ------------------------------------------------------------------------------------------------ GET status

/**
 * The browser's key for the chat history of the signed-in person: a one-way hash of the user id (never the id), so the
 * page keeps one person's history apart from the next one's on a shared browser. Null when nobody is signed in.
 */
export function clientChatViewerKey(userId: string): string {
    return createHash('sha256').update(`kezek.clientChat:${userId}`, 'utf8').digest('hex').slice(0, 24);
}

/**
 * GET /api/public/salons/[slug]/assistant → {enabled, viewer, guest_token, whatsapp_url, telegram_url, staff_chat}. staff_chat:
 * {enabled, open}: may a person be called (§v7) and is this client already talking to one. guest_token: a
 * random key for a visitor without an account, null when signed in or when guests may not write (they sign in first). Never an error the page has to
 * handle: anything that goes wrong reads as enabled:false and no links, and the page shows exactly what it showed before. The deployment gate comes first: off, no session is read at all. whatsapp_url is the salon's «Записаться через
 * WhatsApp» link (docs/assistant/WHATSAPP_ASSISTANT.md), null unless WhatsApp is connected and the salon turned it on;
 * telegram_url is the same for the Kelchi bot (docs/assistant/TELEGRAM_ASSISTANT.md).
 */
export async function runClientAssistantStatusHttp(req: Request, context: unknown): Promise<NextResponse> {
    const off = (viewer: string | null = null) => createSuccessResponse(undefined, { enabled: false, viewer, guest_token: null, whatsapp_url: null, telegram_url: null, staff_chat: null });
    if (!clientAssistantEnabled()) return off();
    const slug = await slugOf(context);
    if (!slug) return off();
    try {
        const user = await resolveOptionalRequestUser(req);
        const viewer = user ? clientChatViewerKey(user.id) : null;
        const business = await businessOf(slug);
        if (!business) return off(viewer);
        const admin = getServiceClient();
        const locale = await requestLocale();
        const [status, whatsappUrl, telegramUrl, staffChat] = await Promise.all([
            readClientAssistantStatus(admin, business.id),
            readWhatsAppSalonUrl(admin, business.id, business.name, locale),
            readTelegramBusinessUrl(admin, business.id, business.name, locale),
            readStaffChatStatus(admin, business.id, user?.id ?? null),
        ]);
        // A new key on every answer: the page keeps the first one it got. Nobody signed in and guests may write.
        const guestToken = !user && status?.guest ? randomBytes(32).toString('hex') : null;
        return createSuccessResponse(undefined, { enabled: status?.available === true, viewer, guest_token: guestToken, whatsapp_url: whatsappUrl, telegram_url: telegramUrl, staff_chat: staffChat });
    } catch (error) {
        logError('ClientAssistant', 'Status check failed', { name: error instanceof Error ? error.name : typeof error });
        return off();
    }
}

// ------------------------------------------------------------------------------------------------ chat

// The history the client may send: the bounded history and the message (the page trims each turn to maxHistoryChars;
// twice that is accepted and cut, anything longer or more turns is a 400).
const bodySchema = z.object({
    messages: z.array(z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(Math.max(CLIENT_ASSISTANT_LIMITS.maxHistoryChars, CLIENT_ASSISTANT_LIMITS.maxMessageChars) * 2),
    })).min(1).max(CLIENT_ASSISTANT_LIMITS.maxHistoryMessages + 1),
    locale: z.enum(['ru', 'ky', 'en']).optional(),
    /** This page shows «Позвать сотрудника» (§v7), so the answer may name it. An older app does not send it. */
    staff_button: z.boolean().optional(),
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

type SalonContext = { salon: PublicBusinessPageData; auth: { client: ChatClient; db: ClientToolContext['db'] } };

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

const tooLarge = () => createErrorResponse('payload_too_large', M['server.clientAssistant.invalidRequest'], undefined, 413);

/** The JSON body, read only up to CLIENT_ASSISTANT_LIMITS.maxBodyBytes (declared length first, then the bytes read). */
async function readBoundedJson(req: Request): Promise<{ ok: true; body: unknown } | { ok: false; response: NextResponse }> {
    const max = CLIENT_ASSISTANT_LIMITS.maxBodyBytes;
    const declared = Number(req.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > max) return { ok: false, response: tooLarge() };
    let bytes: ArrayBuffer;
    try {
        bytes = await req.arrayBuffer();
    } catch {
        return { ok: true, body: undefined };
    }
    if (bytes.byteLength > max) return { ok: false, response: tooLarge() };
    try {
        return { ok: true, body: JSON.parse(new TextDecoder().decode(bytes)) as unknown };
    } catch {
        return { ok: true, body: undefined };
    }
}

/** A refused reservation as the client sees it: busy and the month limit are 429s with their own lines, the rest 503. */
function refusalResponse(reason: RefusalReason): NextResponse {
    if (reason === 'client_busy') return createErrorResponse('client_assistant_busy', M['server.clientAssistant.busy'], { retryAfter: 10 }, 429);
    if (reason === 'salon_busy') return createErrorResponse('client_assistant_busy', M['server.clientAssistant.salonBusy'], { retryAfter: 30 }, 429);
    if (reason === 'guest_limit') return createErrorResponse('client_assistant_guest_limit', M['server.clientAssistant.guestLimit'], undefined, 429);
    if (reason === 'client_month') return createErrorResponse('client_assistant_month_limit', M['server.clientAssistant.monthLimit'], undefined, 429);
    // Off, out of messages or out of money: one answer, no tariff words.
    return unavailable();
}

async function checkGuestAddress(req: Request) {
    const minute = await checkRateLimit(req, { keyPrefix: 'guest-minute', maxRequests: CLIENT_ASSISTANT_LIMITS.guestPerAddressPerMinute, windowMs: MINUTE }, CLIENT_CHAT_ROUTE);
    return minute.success
        ? checkRateLimit(req, { keyPrefix: 'guest-day', maxRequests: CLIENT_ASSISTANT_LIMITS.guestPerAddressPerDay, windowMs: DAY }, CLIENT_CHAT_ROUTE)
        : minute;
}

/** POST /api/public/salons/[slug]/assistant/chat {messages, locale?} → SSE delta / tool / draft / done / error. */
export async function runClientAssistantChatHttp(req: Request, context: unknown): Promise<Response> {
    if (!clientAssistantEnabled()) return unavailable();
    const auth = await resolveRequestAuthContext(req, 'ClientAssistant');
    const guestHash = guestHashOf(req);
    if (auth instanceof Response && (auth.status !== 401 || !guestHash)) return authRequired();
    const client: ChatClient = auth instanceof Response ? { userId: null, guestHash: guestHash as string } : { userId: auth.user.id, guestHash: null };

    // Before any salon read or body parse: a client across every salon, 5 a minute and 20 a day; guests by address.
    const limit = client.userId === null ? await checkGuestAddress(req) : await checkVerifiedUserRateLimits(req, CLIENT_CHAT_ROUTE, client.userId, [
        { maxRequests: CLIENT_ASSISTANT_LIMITS.messagesPerMinute, windowMs: MINUTE },
        { maxRequests: CLIENT_ASSISTANT_LIMITS.messagesPerDay, windowMs: DAY },
    ]);
    if (!limit.success) {
        if (limit.unavailable) return createErrorResponse('service_unavailable', M['server.clientAssistant.limiterUnavailable'], undefined, 503);
        return createErrorResponse('client_assistant_rate_limited', M['server.clientAssistant.rateLimited'], { retryAfter: limit.retryAfter ?? 60 }, 429);
    }

    const read = await readBoundedJson(req);
    if (!read.ok) return read.response;
    const parsed = bodySchema.safeParse(read.body);
    if (!parsed.success) return createErrorResponse('validation', M['server.clientAssistant.invalidRequest'], undefined, 400);
    const conversation = boundedClientConversation(parsed.data.messages);
    if (!conversation.ok) {
        return createErrorResponse('validation',
            conversation.reason === 'too_long' ? M['server.clientAssistant.messageTooLong'] : M['server.clientAssistant.invalidRequest'],
            { max: CLIENT_ASSISTANT_LIMITS.maxMessageChars }, 400);
    }

    const salon = await resolveSalon(context);
    if (isResponse(salon)) return salon;
    // A guest has no session to read with: no tool uses it for them (my_bookings refuses first).
    const db = auth instanceof Response ? createSupabaseAnonClient() : auth.supabase;
    const ctx: SalonContext = { salon, auth: { client, db: db as unknown as ClientToolContext['db'] } };
    const bizId = salon.biz.id;

    const admin = getServiceClient();
    const reserve = await reserveClientMessage(admin, bizId, client);
    if (reserve.kind === 'unavailable') return unavailable();
    if (reserve.kind === 'refused') return refusalResponse(reserve.reason);
    const usageId = reserve.usageId;
    const model = clientAssistantModel();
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
    let emitSlots: (starts: string[]) => void = () => undefined;
    let emitBookings: (items: BookingsEvent['items']) => void = () => undefined;
    let toolContext: ClientToolContext;
    let tz: string;
    let today: string;
    try {
        locale = parsed.data.locale ?? await requestLocale();
        tz = salon.biz.tz || 'Asia/Bishkek';
        today = salonToday(tz);
        const branchIds = salon.branches.map((branch) => branch.id);
        const [branchHours, closures] = await Promise.all([readBranchWeekHours(bizId, branchIds, admin), readClosuresAhead(admin, branchIds, today)]);
        toolContext = {
            salon, branchHours, closures,
            anon: createSupabaseAnonClient() as unknown as ClientToolContext['anon'],
            db: ctx.auth.db,
            admin: admin as unknown as ClientToolContext['admin'],
            userId: ctx.auth.client.userId, guestHash: ctx.auth.client.guestHash, locale, today, tz,
            drafts: { count: 0 },
            onDraft: (draft) => emitDraft(draft),
            onSlots: (starts) => emitSlots(starts),
            onBookings: (items) => emitBookings(items),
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
            emitSlots = (starts) => emit({ event: 'slots', data: { tz, starts } });
            emitBookings = (items) => emit({ event: 'bookings', data: { tz, items } });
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
                        context: clientAssistantContextMessage({ today, tz, salonName: salon.biz.name ?? null, locale, guest: ctx.auth.client.userId === null, staffButton: parsed.data.staff_button === true }),
                        executeTool: (name, input) => executeClientTool(toolContext, name, input),
                        tools: CLIENT_ASSISTANT_TOOLS,
                        system: CLIENT_ASSISTANT_SYSTEM_PROMPT,
                        boundMessage: CLIENT_ASSISTANT_BOUND_MESSAGE,
                        bounds: {
                            maxToolRounds: CLIENT_ASSISTANT_LIMITS.maxToolRounds,
                            maxTokens: CLIENT_ASSISTANT_LIMITS.maxTokens,
                            effort: CLIENT_ASSISTANT_LIMITS.effort,
                        },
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

type DraftScope = { bizId: string; client: ChatClient; draftId: string; admin: ReturnType<typeof getServiceClient> };

/** guestAllowed: a visitor without an account may cancel their own draft; only a signed-in client confirms one. */
async function resolveDraftScope(req: Request, context: unknown, guestAllowed: boolean): Promise<DraftScope | NextResponse> {
    if (!clientAssistantEnabled()) return unavailable();
    const auth = await resolveRequestAuthContext(req, 'ClientAssistantDraft');
    const guestHash = guestHashOf(req);
    if (auth instanceof Response && (!guestAllowed || auth.status !== 401 || !guestHash)) return authRequired();
    const client: ChatClient = auth instanceof Response ? { userId: null, guestHash: guestHash as string } : { userId: auth.user.id, guestHash: null };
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
    const perMinute = { maxRequests: CLIENT_ASSISTANT_LIMITS.draftActionsPerMinute, windowMs: MINUTE };
    const limit = client.userId === null
        ? await checkRateLimit(req, { ...perMinute, keyPrefix: 'guest-minute' }, CLIENT_DRAFTS_ROUTE)
        : await checkVerifiedUserRateLimits(req, CLIENT_DRAFTS_ROUTE, client.userId, [perMinute]);
    if (!limit.success) {
        if (limit.unavailable) return createErrorResponse('service_unavailable', M['server.clientAssistant.draft.unavailable'], undefined, 503);
        return createErrorResponse('rate_limit', M['server.clientAssistant.draft.rateLimited'], { retryAfter: limit.retryAfter ?? 60 }, 429);
    }
    const admin = getServiceClient();
    // The salon turned the chat off: its open cards can no longer be booked from here (the normal flow stays).
    const status = await readClientAssistantStatus(admin, bizId);
    if (!status?.enabled) return unavailable();
    // Prepared before signing in, in this very tab: the draft becomes this client's own.
    if (client.userId !== null && guestHash) {
        await adoptGuestDraft({ admin: admin as unknown as ClientDraftRpc, bizId, clientId: client.userId, draftId, guestHash });
    }
    return { bizId, client, draftId, admin };
}

/** The optional body of a confirm, {client_phone}: the number typed on the card after client_phone_required. */
async function readTypedPhone(req: Request): Promise<string | undefined | NextResponse> {
    const body = await req.json().catch(() => null) as { client_phone?: unknown } | null;
    const typed = body && typeof body === 'object' ? body.client_phone : undefined;
    if (typed === undefined || typed === null) return undefined;
    return (typeof typed === 'string' ? normalizePhoneE164(typed) : null)
        ?? createErrorResponse('invalid_client_phone', serverBookingRu['server.booking.guestPhoneInvalid'], undefined, 400);
}

/** Who takes the client: with nobody chosen it may be another master than the card names. Null when it could not be read. */
async function bookedMaster(scope: DraftScope, bookingId: string): Promise<string | null> {
    try {
        const { data } = await scope.admin.from('bookings').select('staff:staff(full_name)').eq('id', bookingId).eq('biz_id', scope.bizId).maybeSingle();
        const staff = (data as { staff?: { full_name?: string | null } | Array<{ full_name?: string | null }> | null } | null)?.staff;
        return ((Array.isArray(staff) ? staff[0] : staff)?.full_name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || null;
    } catch {
        return null;
    }
}

/**
 * POST …/drafts/[id]/confirm → {ok, booking_id, already_confirmed, staff_name?}. Does not use the salon's message quota. A client
 * without a number of their own is answered 400 client_phone_required: the card asks for it, and the same draft is confirmed with it.
 */
export async function runClientDraftConfirmHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = await resolveDraftScope(req, context, false);
    if (isResponse(scope)) return scope;
    if (scope.client.userId === null) return authRequired();
    const clientPhone = await readTypedPhone(req);
    if (isResponse(clientPhone)) return clientPhone;
    const result = await confirmClientDraft({
        admin: scope.admin as unknown as ClientDraftRpc, req, bizId: scope.bizId, clientId: scope.client.userId, draftId: scope.draftId, clientPhone,
    });
    switch (result.kind) {
        case 'confirmed': {
            const staffName = await bookedMaster(scope, result.bookingId);
            return createSuccessResponse(undefined, { booking_id: result.bookingId, already_confirmed: result.already, ...(staffName ? { staff_name: staffName } : {}) });
        }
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
    const scope = await resolveDraftScope(req, context, true);
    if (isResponse(scope)) return scope;
    const result = await cancelClientDraft({ admin: scope.admin as unknown as ClientDraftRpc, bizId: scope.bizId, client: scope.client, draftId: scope.draftId });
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
async function resolveOwner(req?: Request): Promise<OwnerScope | NextResponse> {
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
    const mismatch = businessMismatchResponse(req, manager.bizId);
    if (mismatch) return mismatch;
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

/** «Запись через WhatsApp» and «Запись через Telegram» of the settings card; null when one could not be read (no row). */
type MessengerSections = Record<'whatsapp' | 'telegram', ChatSettings | null> & { staff: { enabled: boolean } | null };

function settingsResponse(result: Awaited<ReturnType<typeof readClientAssistantSettings>>, messengers: MessengerSections): NextResponse {
    if (!result.ok) {
        return result.forbidden
            ? createErrorResponse('forbidden', M['server.clientAssistant.settings.forbidden'], undefined, 403)
            : createErrorResponse('service_unavailable', M['server.clientAssistant.settings.unavailable'], undefined, 503);
    }
    return createSuccessResponse(undefined, { deployment_enabled: clientAssistantEnabled(), ...result.data, ...messengers });
}

/** The salon's name for the WhatsApp link's prefilled text ('' when it cannot be read: the link still carries the code). */
async function salonNameOf(admin: OwnerScope['admin'], bizId: string): Promise<string> {
    try {
        const { data } = await admin.from('businesses').select('name').eq('id', bizId).maybeSingle();
        return (data as { name?: string | null } | null)?.name ?? '';
    } catch {
        return '';
    }
}

/** The messenger rows of the settings card. A database without the Telegram migration reads as «telegram: null». */
async function messengerSections(scope: OwnerScope): Promise<MessengerSections> {
    const [name, locale] = await Promise.all([salonNameOf(scope.admin, scope.bizId), requestLocale()]);
    const [whatsapp, telegram, staff] = await Promise.all([
        readWhatsAppSettings(scope.admin, scope.bizId, scope.userId, name, locale),
        readTelegramSettings(scope.admin, scope.bizId, scope.userId, name, locale),
        readStaffChatSwitch(scope.admin, scope.bizId, scope.userId),
    ]);
    return { whatsapp: whatsapp.ok ? whatsapp.data : null, telegram: telegram.ok ? telegram.data : null, staff };
}

/**
 * GET /api/dashboard/client-assistant → {deployment_enabled, enabled, available, used, quota, plan_code, resets_at,
 * exhausted_reason, required_plan, whatsapp: {connected, enabled, in_plan, available, url} | null, telegram: the same, staff: {enabled} | null}
 */
export async function runClientAssistantSettingsReadHttp(req?: Request): Promise<NextResponse> {
    const scope = await resolveOwner(req);
    if (isResponse(scope)) return scope;
    const [settings, messengers] = await Promise.all([readClientAssistantSettings(scope.admin, scope.bizId, scope.userId), messengerSections(scope)]);
    return settingsResponse(settings, messengers);
}

const toggleSchema = z.union([
    z.object({ enabled: z.boolean() }).strict(),
    z.object({ whatsapp_enabled: z.boolean() }).strict(),
    z.object({ telegram_enabled: z.boolean() }).strict(),
    z.object({ staff_enabled: z.boolean() }).strict(),
]);
const MESSENGER_REFUSALS = {
    whatsapp: {
        not_connected: ['whatsapp_not_connected', M['server.clientAssistant.settings.whatsappNotConnected']],
        not_in_plan: ['whatsapp_not_in_plan', M['server.clientAssistant.settings.whatsappNotInPlan']],
    },
    telegram: {
        not_connected: ['telegram_not_connected', M['server.clientAssistant.settings.telegramNotConnected']],
        not_in_plan: ['telegram_not_in_plan', M['server.clientAssistant.settings.telegramNotInPlan']],
    },
} as const;

/** POST /api/dashboard/client-assistant {enabled} | {whatsapp_enabled} | {telegram_enabled} | {staff_enabled} → the same body as GET. */
export async function runClientAssistantSettingsWriteHttp(req: Request): Promise<NextResponse> {
    const scope = await resolveOwner(req);
    if (isResponse(scope)) return scope;
    const parsed = toggleSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) return createErrorResponse('validation', M['server.clientAssistant.settings.invalid'], undefined, 400);
    if ('staff_enabled' in parsed.data) {
        const changed = await setStaffChatEnabled(scope.admin, scope.bizId, scope.userId, parsed.data.staff_enabled);
        if (!changed.ok) {
            return changed.reason === 'forbidden'
                ? createErrorResponse('forbidden', M['server.clientAssistant.settings.forbidden'], undefined, 403)
                : createErrorResponse('service_unavailable', M['server.clientAssistant.settings.unavailable'], undefined, 503);
        }
        const [settings, messengers] = await Promise.all([readClientAssistantSettings(scope.admin, scope.bizId, scope.userId), messengerSections(scope)]);
        return settingsResponse(settings, messengers);
    }
    if (!('enabled' in parsed.data)) {
        const [channel, set, enabled] = 'whatsapp_enabled' in parsed.data
            ? ['whatsapp', setWhatsAppEnabled, parsed.data.whatsapp_enabled] as const
            : ['telegram', setTelegramEnabled, parsed.data.telegram_enabled] as const;
        const changed = await set(scope.admin, scope.bizId, scope.userId, enabled, await salonNameOf(scope.admin, scope.bizId), await requestLocale());
        if (!changed.ok) {
            if (changed.reason === 'forbidden') return createErrorResponse('forbidden', M['server.clientAssistant.settings.forbidden'], undefined, 403);
            if (changed.reason === 'unavailable') return createErrorResponse('service_unavailable', M['server.clientAssistant.settings.unavailable'], undefined, 503);
            const [code, message] = MESSENGER_REFUSALS[channel][changed.reason];
            return createErrorResponse(code, message, undefined, 409);
        }
        const [settings, messengers] = await Promise.all([readClientAssistantSettings(scope.admin, scope.bizId, scope.userId), messengerSections(scope)]);
        return settingsResponse(settings, { ...messengers, [channel]: changed.data });
    }
    const [settings, messengers] = await Promise.all([
        setClientAssistantEnabled(scope.admin, scope.bizId, scope.userId, parsed.data.enabled), messengerSections(scope),
    ]);
    return settingsResponse(settings, messengers);
}
