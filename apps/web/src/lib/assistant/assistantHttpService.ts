import type Anthropic from '@anthropic-ai/sdk';
import { after, type NextResponse } from 'next/server';
import { z } from 'zod';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { accessCheckUnavailableResponse } from '@/lib/adminHttpAccess';
import { createErrorResponse, createSuccessResponse, featureDisabledResponse } from '@/lib/apiErrorHandler';
import type { DraftEvent } from '@/lib/assistant/assistantBookingEngine';
import { ASSISTANT_DEADLINE_MS, AssistantLoopError, questionCounts, runAssistantLoop, type LoopOutcome } from '@/lib/assistant/assistantChatService';
import { createAssistantClient } from '@/lib/assistant/assistantClient';
import { ASSISTANT_LIMITS, assistantEnabled, assistantModel } from '@/lib/assistant/assistantConfig';
import { assistantText, serverAssistantRu as M } from '@/lib/assistant/assistantMessages';
import { assistantContextMessage } from '@/lib/assistant/assistantPrompt';
import { readAssistantQuota, reserveAssistantQuestion, settleAssistantQuestion } from '@/lib/assistant/assistantQuotaService';
import { sseFrame, type AssistantSseEvent } from '@/lib/assistant/assistantSse';
import { assistantToolsFor, executeAssistantTool, type ToolContext } from '@/lib/assistant/assistantTools';
import { businessMismatchResponse } from '@/lib/assistant/requestedBusiness';
import { getBizContextForManagers } from '@/lib/authBiz';
import { BizAccessError } from '@/lib/authDiagnostics';
import { readPlanAccess } from '@/lib/billing/planAccess';
import { readFinanceReportToday } from '@/lib/finance/reportSnapshot';
import { logError, logWarn } from '@/lib/log';
import { checkVerifiedPrincipalRateLimit } from '@/lib/rateLimit';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import { sectionDenial } from '@/lib/sections/businessSections';
import { requestLocale } from '@/lib/serverMessages';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * HTTP layer of «Помощник» (docs/assistant/ASSISTANT.md, docs/api/BUSINESS_WORKFLOWS.md):
 *   GET  /api/dashboard/assistant/quota  the monthly counter (enabled:false while the deployment gate is off);
 *   POST /api/dashboard/assistant/chat   one question, answered as server-sent events.
 * Who: owner, admin or manager of the current business (cookie or the app's Bearer token), checked again in SQL
 * (finance_can_manage_business). A failed role lookup is 503, never "no access".
 * While the owner keeps the section off (docs/BUSINESS_SECTIONS.md) a question is 409 section_off before anything is counted,
 * and the quota answers enabled:false with section_off:true, so an older app hides its entry too.
 */

export const ASSISTANT_CHAT_ROUTE = '/api/dashboard/assistant/chat';

/**
 * Whether the people who may use the assistant may also book (propose_booking is offered only then). The assistant's
 * roles are owner, admin and manager (finance_can_manage_business); the dashboard booking command admits exactly them
 * too (_internal_booking_actor_allowed starts with finance_can_manage_business), so today every assistant user may book.
 * If the two rules ever diverge, this becomes a per-person check.
 */
const ASSISTANT_CAN_BOOK = true;
const PRINCIPAL_LIMIT = { maxRequests: ASSISTANT_LIMITS.questionsPerMinute, windowMs: 60_000 };

type ManagerContext = Awaited<ReturnType<typeof getBizContextForManagers>>;
type Context = { manager: ManagerContext; admin: ReturnType<typeof getServiceClient> };

const isResponse = (value: unknown): value is NextResponse => value instanceof Response;

async function resolveContext(req?: Request): Promise<Context | NextResponse> {
    let manager: ManagerContext;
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
    return { manager, admin: getServiceClient() };
}

const unavailable = () => featureDisabledResponse(M['server.assistant.unavailable'], 'assistant_unavailable');

/** GET /api/dashboard/assistant/quota */
export async function runAssistantQuotaHttp(req?: Request): Promise<NextResponse> {
    const ctx = await resolveContext(req);
    if (isResponse(ctx)) return ctx;
    const sectionOff = assistantEnabled() && await sectionDenial(ctx.admin, ctx.manager.bizId, 'assistant') !== null;
    if (!assistantEnabled() || sectionOff) {
        return createSuccessResponse(undefined, { enabled: false, used: 0, quota: 0, plan_code: null, resets_at: null, exhausted_reason: null, ...(sectionOff ? { section_off: true } : {}) });
    }
    const quota = await readAssistantQuota(ctx.admin, ctx.manager.bizId, ctx.manager.userId);
    if (!quota.ok) {
        return quota.forbidden
            ? createErrorResponse('forbidden', M['server.assistant.forbidden'], undefined, 403)
            : createErrorResponse('service_unavailable', M['server.assistant.quotaUnavailable'], undefined, 503);
    }
    return createSuccessResponse(undefined, { ...quota.data });
}

const bodySchema = z.object({
    messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(20_000) })).min(1).max(60),
    locale: z.enum(['ru', 'ky', 'en']).optional(),
});

type ChatMessage = { role: 'user' | 'assistant'; content: string };

/**
 * The messages sent to the model: the last ASSISTANT_LIMITS.maxHistoryMessages earlier messages (each cut to
 * maxHistoryChars, empty ones dropped, starting with a user turn) and the question. Exported for tests.
 */
export function boundedConversation(messages: ChatMessage[]):
    { ok: true; messages: Anthropic.Beta.Messages.BetaMessageParam[] } | { ok: false; reason: 'invalid' | 'too_long' } {
    const question = messages[messages.length - 1];
    if (!question || question.role !== 'user') return { ok: false, reason: 'invalid' };
    const text = question.content.trim();
    if (!text) return { ok: false, reason: 'invalid' };
    if (text.length > ASSISTANT_LIMITS.maxQuestionChars) return { ok: false, reason: 'too_long' };
    const history = messages.slice(0, -1)
        .slice(-ASSISTANT_LIMITS.maxHistoryMessages)
        .map((message) => ({ role: message.role, content: message.content.trim().slice(0, ASSISTANT_LIMITS.maxHistoryChars) }))
        .filter((message) => message.content.length > 0);
    while (history.length > 0 && history[0].role !== 'user') history.shift();
    return { ok: true, messages: [...history, { role: 'user', content: text }] };
}

async function readBody(req: Request): Promise<unknown> {
    try {
        return await req.json();
    } catch {
        return undefined;
    }
}

function businessToday(tz: string): string {
    try {
        return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    } catch {
        return new Date().toISOString().slice(0, 10);
    }
}

/** A short, PII-free code for the ledger. */
export function errorCodeOf(error: unknown, signals: { client?: AbortSignal; deadline?: AbortSignal } = {}): string {
    if (signals.deadline?.aborted) return 'deadline';
    if (signals.client?.aborted) return 'client_aborted';
    const status = (error as { status?: unknown } | null)?.status;
    if (typeof status === 'number') return `api_${status}`;
    const name = (error as { name?: unknown } | null)?.name;
    if (name === 'APIUserAbortError') return 'client_aborted';
    if (name === 'APIConnectionTimeoutError') return 'api_timeout';
    if (name === 'APIConnectionError') return 'api_connection';
    return 'loop_error';
}

/**
 * The Anthropic account is out of credits (monthly prepaid credits; the API answers 400 invalid_request_error / a billing
 * error "Your credit balance is too low ..." until they are topped up). Not retried, never counted against the business.
 */
export function isProviderCreditExhausted(error: unknown): boolean {
    type Body = { type?: unknown; message?: unknown; error?: Body };
    const e = (error ?? {}) as { status?: unknown; message?: unknown; error?: Body };
    if (e.status !== 400 && e.status !== 402) return false;
    const body = e.error?.error ?? e.error;
    if (body?.type === 'billing_error') return true;
    const text = [e.message, body?.message].filter((v): v is string => typeof v === 'string').join(' ');
    return /credit balance is too low/i.test(text);
}

/** What may be logged of a failure: the HTTP status and the Anthropic request id, never the error object or its text. */
function errorFacts(error: unknown): { status: number | null; requestId: string | null; name: string | null } {
    const e = (error ?? {}) as { status?: unknown; requestID?: unknown; name?: unknown };
    return {
        status: typeof e.status === 'number' ? e.status : null,
        requestId: typeof e.requestID === 'string' ? e.requestID : null,
        name: typeof e.name === 'string' ? e.name.slice(0, 60) : null,
    };
}

const emptyOutcome = (model: string): LoopOutcome => ({
    stop: 'other', cutOff: false, maxTokens: false, textSent: false, toolRounds: 0, completedCalls: 0,
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, costMicroUsd: 0, model,
});

/** Keeps the function alive until the question is settled, also when the client goes away (Next `after`). */
function keepAliveUntil(done: Promise<unknown>) {
    try {
        after(() => done);
    } catch {
        // Outside a request scope (tests): the stream itself awaits the work.
    }
}

/** POST /api/dashboard/assistant/chat */
export async function runAssistantChatHttp(req: Request): Promise<Response> {
    if (!assistantEnabled()) return unavailable();
    const ctx = await resolveContext(req);
    if (isResponse(ctx)) return ctx;
    const { bizId, userId } = ctx.manager;
    const off = await sectionDenial(ctx.admin, bizId, 'assistant');
    if (off) return off;

    const parsed = bodySchema.safeParse(await readBody(req));
    if (!parsed.success) return createErrorResponse('validation', M['server.assistant.invalidRequest'], undefined, 400);
    const conversation = boundedConversation(parsed.data.messages);
    if (!conversation.ok) {
        return createErrorResponse('validation',
            conversation.reason === 'too_long' ? M['server.assistant.questionTooLong'] : M['server.assistant.invalidRequest'],
            { max: ASSISTANT_LIMITS.maxQuestionChars }, 400);
    }

    const limit = await checkVerifiedPrincipalRateLimit(req, ASSISTANT_CHAT_ROUTE, { userId, bizId }, PRINCIPAL_LIMIT);
    if (!limit.success) {
        if (limit.unavailable) return createErrorResponse('service_unavailable', M['server.assistant.quotaUnavailable'], undefined, 503);
        return createErrorResponse('assistant_rate_limited', M['server.assistant.rateLimited'], { retryAfter: limit.retryAfter ?? 60 }, 429);
    }

    const reserve = await reserveAssistantQuestion(ctx.admin, bizId, userId);
    if (reserve.kind === 'forbidden') return createErrorResponse('forbidden', M['server.assistant.forbidden'], undefined, 403);
    if (reserve.kind === 'unavailable') return createErrorResponse('service_unavailable', M['server.assistant.quotaUnavailable'], undefined, 503);
    if (reserve.kind === 'exhausted') {
        return createErrorResponse('assistant_quota_exhausted', M['server.assistant.quotaExhausted'], {
            reason: reserve.reason, used: reserve.used, quota: reserve.quota, plan_code: reserve.planCode, required_plan: reserve.requiredPlan,
        }, 429);
    }
    const usageId = reserve.usageId;
    const model = assistantModel();
    const settle = (status: 'answered' | 'failed', errorCode: string | null, spent: LoopOutcome) => settleAssistantQuestion(ctx.admin, {
        usageId, bizId, status, model: spent.model,
        inputTokens: spent.usage.inputTokens + spent.usage.cacheWriteTokens,
        outputTokens: spent.usage.outputTokens,
        cacheReadTokens: spent.usage.cacheReadTokens,
        costMicroUsd: spent.costMicroUsd,
        toolRounds: spent.toolRounds,
        errorCode,
    });

    // From here on the question is reserved: whatever throws before the stream starts settles it as failed.
    let locale: ReportsLocale;
    let emitDraft: (draft: DraftEvent) => void = () => undefined;
    let tz: string;
    let today: string;
    let toolContext: ToolContext;
    try {
        locale = parsed.data.locale ?? await requestLocale();
        tz = ctx.manager.business?.tz || 'Asia/Bishkek';
        try {
            today = await readFinanceReportToday(ctx.admin, bizId);
        } catch (error) {
            logWarn('Assistant', 'Business calendar unavailable; using the time zone', { bizId, ...errorFacts(error) });
            today = businessToday(tz);
        }
        const planAccess = await readPlanAccess(ctx.admin, bizId);
        toolContext = {
            admin: ctx.admin, supabase: ctx.manager.supabase, bizId, userId, locale, planAccess, today,
            // v2 booking tools: per-question state; drafts reach the page as 'draft' events (set once the stream starts).
            booking: { tz, clientRefs: new Map(), drafts: { count: 0 }, onDraft: (draft) => emitDraft(draft) },
        };
    } catch (error) {
        await settle('failed', 'setup_failed', emptyOutcome(model));
        throw error;
    }

    // The hard stop: every SDK call is aborted at ASSISTANT_DEADLINE_MS, well before Vercel ends the function at 300 s.
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), ASSISTANT_DEADLINE_MS);
    const signal = AbortSignal.any([req.signal, deadline.signal]);
    const signals = { client: req.signal, deadline: deadline.signal };
    const counter = { used: reserve.used, quota: reserve.quota };

    let finish: () => void = () => undefined;
    keepAliveUntil(new Promise<void>((resolve) => { finish = resolve; }));

    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
        async start(controller) {
            const emit = (frame: AssistantSseEvent) => {
                try { controller.enqueue(encoder.encode(sseFrame(frame))); } catch { /* the client went away */ }
            };
            emitDraft = (draft) => emit({ event: 'draft', data: draft });
            const note = (outcome: LoopOutcome, key: 'server.assistant.stream.refused' | 'server.assistant.stream.tooBroad') =>
                emit({ event: 'delta', data: { text: (outcome.textSent ? '\n\n' : '') + assistantText(locale, key) } });
            try {
                let outcome: LoopOutcome | null = null;
                let failure: AssistantLoopError | null = null;
                try {
                    outcome = await runAssistantLoop({
                        client: createAssistantClient(),
                        model,
                        messages: conversation.messages,
                        context: assistantContextMessage({ today, tz, businessName: ctx.manager.business?.name ?? null, locale }),
                        executeTool: (name, input) => executeAssistantTool(toolContext, name, input),
                        tools: assistantToolsFor(ASSISTANT_CAN_BOOK),
                        emit,
                        signal,
                    });
                } catch (error) {
                    failure = error instanceof AssistantLoopError ? error : new AssistantLoopError(error, emptyOutcome(model));
                }

                if (outcome) {
                    if (!questionCounts(outcome, true)) {
                        // A turn that ended with nothing to show (max_tokens before any text, no tool round): not counted.
                        await settle('failed', 'empty_answer', outcome);
                        emit({ event: 'error', data: { code: 'assistant_failed', message: assistantText(locale, 'server.assistant.stream.failed') } });
                        return;
                    }
                    if (outcome.stop === 'refusal') note(outcome, 'server.assistant.stream.refused');
                    else if (outcome.cutOff || !outcome.textSent) note(outcome, 'server.assistant.stream.tooBroad');
                    await settle('answered', outcome.stop === 'refusal' ? 'refusal' : outcome.cutOff ? 'bounded' : null, outcome);
                    emit({ event: 'done', data: counter });
                    return;
                }

                const spent = failure!.partial;
                if (isProviderCreditExhausted(failure!.cause)) {
                    // Our provider account is empty, not the business's fault: free, and the alert must fire (logError = Sentry).
                    logError('Assistant', 'Anthropic credits exhausted', { bizId, ...errorFacts(failure!.cause) });
                    await settle('failed', 'provider_credit_exhausted', spent);
                    emit({ event: 'error', data: { code: 'assistant_unavailable', message: assistantText(locale, 'server.assistant.stream.providerUnavailable') } });
                    return;
                }
                const code = errorCodeOf(failure!.cause, signals);
                const counts = questionCounts(spent, false);
                if (code === 'deadline') {
                    // Out of time: whatever was produced is the answer, with the "too broad" note.
                    note(spent, 'server.assistant.stream.tooBroad');
                    await settle(counts ? 'answered' : 'failed', counts ? 'bounded' : 'deadline', spent);
                    if (counts) emit({ event: 'done', data: counter });
                    else emit({ event: 'error', data: { code: 'assistant_failed', message: assistantText(locale, 'server.assistant.stream.failed') } });
                    return;
                }
                if (code !== 'client_aborted') logError('Assistant', 'Assistant question failed', { bizId, code, ...errorFacts(failure!.cause) });
                // Once a model call finished or produced output the question counts (its real cost is recorded).
                await settle(counts ? 'answered' : 'failed', code, spent);
                if (counts) {
                    emit({ event: 'error', data: { code: 'assistant_interrupted', message: assistantText(locale, 'server.assistant.stream.interrupted') } });
                } else {
                    emit({ event: 'error', data: { code: 'assistant_failed', message: assistantText(locale, 'server.assistant.stream.failed') } });
                }
            } catch (error) {
                // A bug after the loop: the reservation must not stay open.
                logError('Assistant', 'Assistant stream handling failed', { bizId, ...errorFacts(error) });
                await settle('failed', 'stream_failed', emptyOutcome(model));
                emit({ event: 'error', data: { code: 'assistant_failed', message: assistantText(locale, 'server.assistant.stream.failed') } });
            } finally {
                clearTimeout(timer);
                try { controller.close(); } catch { /* already closed */ }
                finish();
            }
        },
    });

    return new Response(body, {
        status: 200,
        headers: {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'X-Accel-Buffering': 'no',
        },
    });
}
