import type Anthropic from '@anthropic-ai/sdk';
import type { NextResponse } from 'next/server';
import { z } from 'zod';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { accessCheckUnavailableResponse } from '@/lib/adminHttpAccess';
import { createErrorResponse, createSuccessResponse, featureDisabledResponse } from '@/lib/apiErrorHandler';
import { AssistantLoopError, runAssistantLoop, type LoopOutcome } from '@/lib/assistant/assistantChatService';
import { createAssistantClient } from '@/lib/assistant/assistantClient';
import { ASSISTANT_LIMITS, assistantEnabled, assistantModel } from '@/lib/assistant/assistantConfig';
import { assistantText, serverAssistantRu as M } from '@/lib/assistant/assistantMessages';
import { assistantContextMessage } from '@/lib/assistant/assistantPrompt';
import { readAssistantQuota, reserveAssistantQuestion, settleAssistantQuestion } from '@/lib/assistant/assistantQuotaService';
import { sseFrame, type AssistantSseEvent } from '@/lib/assistant/assistantSse';
import { executeAssistantTool, type ToolContext } from '@/lib/assistant/assistantTools';
import { getBizContextForManagers } from '@/lib/authBiz';
import { BizAccessError } from '@/lib/authDiagnostics';
import { readPlanAccess } from '@/lib/billing/planAccess';
import { readFinanceReportToday } from '@/lib/finance/reportSnapshot';
import { logError, logWarn } from '@/lib/log';
import { checkVerifiedPrincipalRateLimit } from '@/lib/rateLimit';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import { requestLocale } from '@/lib/serverMessages';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * HTTP layer of «Помощник» (docs/assistant/ASSISTANT.md, docs/api/BUSINESS_WORKFLOWS.md):
 *   GET  /api/dashboard/assistant/quota  the monthly counter (enabled:false while the deployment gate is off);
 *   POST /api/dashboard/assistant/chat   one question, answered as server-sent events.
 * Who: owner, admin or manager of the current business (cookie or the app's Bearer token), checked again in SQL
 * (finance_can_manage_business). A failed role lookup is 503, never "no access".
 */

export const ASSISTANT_CHAT_ROUTE = '/api/dashboard/assistant/chat';
const PRINCIPAL_LIMIT = { maxRequests: ASSISTANT_LIMITS.questionsPerMinute, windowMs: 60_000 };

type ManagerContext = Awaited<ReturnType<typeof getBizContextForManagers>>;
type Context = { manager: ManagerContext; admin: ReturnType<typeof getServiceClient> };

const isResponse = (value: unknown): value is NextResponse => value instanceof Response;

async function resolveContext(): Promise<Context | NextResponse> {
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
    return { manager, admin: getServiceClient() };
}

const unavailable = () => featureDisabledResponse(M['server.assistant.unavailable'], 'assistant_unavailable');

/** GET /api/dashboard/assistant/quota */
export async function runAssistantQuotaHttp(): Promise<NextResponse> {
    const ctx = await resolveContext();
    if (isResponse(ctx)) return ctx;
    if (!assistantEnabled()) {
        return createSuccessResponse(undefined, { enabled: false, used: 0, quota: 0, plan_code: null, resets_at: null });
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
export function errorCodeOf(error: unknown, signal?: AbortSignal): string {
    if (signal?.aborted) return 'client_aborted';
    const status = (error as { status?: unknown } | null)?.status;
    if (typeof status === 'number') return `api_${status}`;
    const name = (error as { name?: unknown } | null)?.name;
    if (name === 'APIUserAbortError') return 'client_aborted';
    if (name === 'APIConnectionTimeoutError') return 'api_timeout';
    if (name === 'APIConnectionError') return 'api_connection';
    return 'loop_error';
}

/** POST /api/dashboard/assistant/chat */
export async function runAssistantChatHttp(req: Request): Promise<Response> {
    if (!assistantEnabled()) return unavailable();
    const ctx = await resolveContext();
    if (isResponse(ctx)) return ctx;
    const { bizId, userId } = ctx.manager;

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
            used: reserve.used, quota: reserve.quota, plan_code: reserve.planCode, required_plan: reserve.requiredPlan,
        }, 429);
    }

    const locale: ReportsLocale = parsed.data.locale ?? await requestLocale();
    const tz = ctx.manager.business?.tz || 'Asia/Bishkek';
    let today: string;
    try {
        today = await readFinanceReportToday(ctx.admin, bizId);
    } catch (error) {
        logWarn('Assistant', 'Business calendar unavailable; using the time zone', { bizId, error });
        today = businessToday(tz);
    }
    const planAccess = await readPlanAccess(ctx.admin, bizId);
    const toolContext: ToolContext = {
        admin: ctx.admin, supabase: ctx.manager.supabase, bizId, userId, locale, planAccess, today,
    };
    const model = assistantModel();
    const usage = { usageId: reserve.usageId, used: reserve.used, quota: reserve.quota };
    const signal = req.signal;

    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
        async start(controller) {
            const emit = (frame: AssistantSseEvent) => {
                try { controller.enqueue(encoder.encode(sseFrame(frame))); } catch { /* the client went away */ }
            };
            let outcome: LoopOutcome | null = null;
            let failure: AssistantLoopError | null = null;
            try {
                outcome = await runAssistantLoop({
                    client: createAssistantClient(),
                    model,
                    messages: conversation.messages,
                    context: assistantContextMessage({ today, tz, businessName: ctx.manager.business?.name ?? null, locale }),
                    executeTool: (name, input) => executeAssistantTool(toolContext, name, input),
                    emit,
                    signal,
                });
            } catch (error) {
                failure = error instanceof AssistantLoopError ? error : new AssistantLoopError(error, {
                    stop: 'other', cutOff: false, textSent: false, toolRounds: 0,
                    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, costMicroUsd: 0, model,
                });
            }

            const spent = (outcome ?? failure!.partial);
            const settle = (status: 'answered' | 'failed', errorCode: string | null) => settleAssistantQuestion(ctx.admin, {
                usageId: usage.usageId, bizId, status, model: spent.model,
                inputTokens: spent.usage.inputTokens + spent.usage.cacheWriteTokens,
                outputTokens: spent.usage.outputTokens,
                cacheReadTokens: spent.usage.cacheReadTokens,
                costMicroUsd: spent.costMicroUsd,
                toolRounds: spent.toolRounds,
                errorCode,
            });

            if (outcome) {
                const prefix = outcome.textSent ? '\n\n' : '';
                if (outcome.stop === 'refusal') {
                    emit({ event: 'delta', data: { text: prefix + assistantText(locale, 'server.assistant.stream.refused') } });
                } else if (outcome.cutOff || !outcome.textSent) {
                    emit({ event: 'delta', data: { text: prefix + assistantText(locale, 'server.assistant.stream.tooBroad') } });
                }
                await settle('answered', outcome.stop === 'refusal' ? 'refusal' : outcome.cutOff ? 'bounded' : null);
                emit({ event: 'done', data: { used: usage.used, quota: usage.quota } });
            } else if (failure) {
                const code = errorCodeOf(failure.cause, signal);
                if (code !== 'client_aborted') logError('Assistant', 'Assistant question failed', { bizId, code, error: failure.cause });
                if (failure.partial.textSent) {
                    // Some answer reached the user: the question counts.
                    await settle('answered', code);
                    emit({ event: 'error', data: { code: 'assistant_interrupted', message: assistantText(locale, 'server.assistant.stream.interrupted') } });
                } else {
                    await settle('failed', code);
                    emit({ event: 'error', data: { code: 'assistant_failed', message: assistantText(locale, 'server.assistant.stream.failed') } });
                }
            }
            try { controller.close(); } catch { /* already closed */ }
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
