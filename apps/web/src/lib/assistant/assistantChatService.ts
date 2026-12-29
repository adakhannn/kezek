import type Anthropic from '@anthropic-ai/sdk';

import { ASSISTANT_LIMITS } from '@/lib/assistant/assistantConfig';
import { costMicroUsd, emptyUsage, type AssistantUsage } from '@/lib/assistant/assistantCost';
import { ASSISTANT_BOUND_MESSAGE, ASSISTANT_SYSTEM_PROMPT } from '@/lib/assistant/assistantPrompt';
import type { AssistantSseEvent } from '@/lib/assistant/assistantSse';
import { ASSISTANT_TOOLS, toolErrorCode, type ToolResult } from '@/lib/assistant/assistantTools';

/**
 * The tool loop of one question (docs/assistant/ASSISTANT.md §Model): Messages API (beta namespace for the server-side
 * refusal fallback), our own read-only tools run here, streamed text forwarded as `delta` events. The system prompt and
 * the tool definitions are the frozen, cached prefix; the per-question context is a mid-conversation system message.
 * Bounds: ASSISTANT_LIMITS (tool rounds, calls per round, tool data per question, max_tokens) and the deadlines below; when one is
 * hit the model is told to answer with what it has (stop = 'bounded').
 */

type BetaMessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type BetaContentBlock = Anthropic.Beta.Messages.BetaContentBlock;
type BetaContentBlockParam = Anthropic.Beta.Messages.BetaContentBlockParam;
type BetaToolUseBlock = Anthropic.Beta.Messages.BetaToolUseBlock;
type BetaToolResultBlockParam = Anthropic.Beta.Messages.BetaToolResultBlockParam;

export type AssistantClient = Pick<Anthropic, 'beta'>;

export type LoopStop = 'end_turn' | 'refusal' | 'bounded' | 'other';

export type LoopOutcome = {
    stop: LoopStop;
    /** The answer stopped at a bound (max_tokens, tools asked for after the last round, the deadline) rather than finishing. */
    cutOff: boolean;
    /** The last model call stopped on max_tokens. */
    maxTokens: boolean;
    /** Some answer text reached the client. */
    textSent: boolean;
    toolRounds: number;
    /** Model calls that finished (a call cut by an abort is not counted, its partial usage is). */
    completedCalls: number;
    usage: AssistantUsage;
    costMicroUsd: number;
    /** The model that served the last call (a refusal fallback may differ from the requested one). */
    model: string;
};

/** Thrown out of the loop with what was spent so far, so the caller can settle the question. */
export class AssistantLoopError extends Error {
    constructor(public readonly cause: unknown, public readonly partial: LoopOutcome) {
        super('Assistant loop failed');
        this.name = 'AssistantLoopError';
    }
}

/**
 * Hard wall-clock limit of one question: the HTTP layer aborts every SDK call at this point (Vercel kills the function at
 * 300 s), so the question is always settled before the platform ends the invocation.
 */
export const ASSISTANT_DEADLINE_MS = 240_000;
/** After this much time no more tool rounds: the model answers with what it has. */
export const ASSISTANT_SOFT_DEADLINE_MS = 150_000;
/** A model call is not started with less time than this left before the hard deadline. */
export const ASSISTANT_MIN_CALL_MS = 30_000;

const REFUSAL_FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/** Blocks that must not be echoed when they precede the last `fallback` block of a turn (refusal fallback rules). */
const DROPPED_BEFORE_FALLBACK = new Set(['thinking', 'redacted_thinking', 'tool_use', 'server_tool_use']);

function lastFallbackIndex(content: BetaContentBlock[]): number {
    let index = -1;
    content.forEach((block, i) => { if (block.type === 'fallback') index = i; });
    return index;
}

/** The assistant turn as it is sent back: unchanged, except the blocks a mid-output fallback makes invalid. */
export function echoContent(content: BetaContentBlock[]): BetaContentBlockParam[] {
    const boundary = lastFallbackIndex(content);
    return content.filter((block, i) => !(i < boundary && DROPPED_BEFORE_FALLBACK.has(block.type))) as unknown as BetaContentBlockParam[];
}

/** The tool calls to run: those after the last fallback boundary (earlier ones are not echoed and get no result). */
export function toolCallsOf(content: BetaContentBlock[]): BetaToolUseBlock[] {
    const boundary = lastFallbackIndex(content);
    return content.filter((block, i): block is BetaToolUseBlock => i > boundary && block.type === 'tool_use');
}

type ToolBudget = { calls: number; chars: number };

/** Runs the tool calls of one round within the per-round and per-question budgets; over budget is a tool error. */
async function runRound(
    calls: BetaToolUseBlock[],
    budget: ToolBudget,
    executeTool: (name: string, input: unknown) => Promise<ToolResult>,
): Promise<Array<BetaToolResultBlockParam & { content: string }>> {
    return Promise.all(calls.map(async (call, index): Promise<BetaToolResultBlockParam & { content: string }> => {
        const refuse = (error: string, hint: string): BetaToolResultBlockParam & { content: string } => ({
            type: 'tool_result', tool_use_id: call.id, is_error: true, content: JSON.stringify({ error, hint }),
        });
        if (index >= ASSISTANT_LIMITS.maxToolCallsPerRound) {
            return refuse('too_many_calls', `Too many calls in one step: at most ${ASSISTANT_LIMITS.maxToolCallsPerRound}.`);
        }
        if (budget.chars >= ASSISTANT_LIMITS.maxToolResultCharsTotal) {
            return refuse('data_budget_exhausted', 'No more data for this question: answer with what you have.');
        }
        budget.calls += 1;
        const result = await executeTool(call.name, call.input);
        budget.chars += result.content.length;
        return { type: 'tool_result', tool_use_id: call.id, content: result.content, ...(result.isError ? { is_error: true } : {}) };
    }));
}

function addUsage(outcome: LoopOutcome, model: string, usage: Partial<Record<string, number | null>> | undefined) {
    const call: AssistantUsage = {
        inputTokens: usage?.input_tokens ?? 0,
        outputTokens: usage?.output_tokens ?? 0,
        cacheReadTokens: usage?.cache_read_input_tokens ?? 0,
        cacheWriteTokens: usage?.cache_creation_input_tokens ?? 0,
    };
    outcome.usage.inputTokens += call.inputTokens;
    outcome.usage.outputTokens += call.outputTokens;
    outcome.usage.cacheReadTokens += call.cacheReadTokens;
    outcome.usage.cacheWriteTokens += call.cacheWriteTokens;
    outcome.costMicroUsd += costMicroUsd(model, call);
}

type StreamLike = {
    on(event: 'text', handler: (delta: string) => void): unknown;
    finalMessage(): Promise<Anthropic.Beta.Messages.BetaMessage>;
    currentMessage?: Anthropic.Beta.Messages.BetaMessage | undefined;
};

export async function runAssistantLoop(params: {
    client: AssistantClient;
    model: string;
    /** History (alternating, first is user) ending with the question. */
    messages: BetaMessageParam[];
    /** Per-question context (today, business, answer language). */
    context: string;
    executeTool: (name: string, input: unknown) => Promise<ToolResult>;
    /** The tools offered (default: all; assistantToolsFor drops propose_booking for a person who may not book). */
    tools?: typeof ASSISTANT_TOOLS;
    /** The frozen system prompt (default: the owner assistant's); the client booking chat passes its own (v3). */
    system?: string;
    /** Sent after the last allowed tool round (default: the owner assistant's). */
    boundMessage?: string;
    /** Applied to the whole text of a turn before it is sent (the client chats: repairMixedWords). */
    finishText?: (text: string) => string;
    /** Tighter bounds of one caller (the client booking chat, v3); each defaults to ASSISTANT_LIMITS / 'medium'. */
    bounds?: { maxToolRounds?: number; maxTokens?: number; effort?: 'low' | 'medium' | 'high' };
    emit: (frame: AssistantSseEvent) => void;
    /** Client abort and the hard deadline, combined by the caller; passed to every SDK call. */
    signal?: AbortSignal;
    now?: () => number;
}): Promise<LoopOutcome> {
    const now = params.now ?? Date.now;
    const started = now();
    const conversation: BetaMessageParam[] = [...params.messages, { role: 'system', content: params.context }];
    const outcome: LoopOutcome = {
        stop: 'other', cutOff: false, maxTokens: false, textSent: false, toolRounds: 0, completedCalls: 0,
        usage: emptyUsage(), costMicroUsd: 0, model: params.model,
    };
    const budget: ToolBudget = { calls: 0, chars: 0 };
    let bounded = false;
    let stream: StreamLike | null = null;
    // The text of the current turn, held until the turn ends: a turn that ends in tool_use is the model thinking aloud
    // between tool calls ("X is in branch 1, so service ...") and never reaches the page.
    const turnText: string[] = [];
    const flushText = () => {
        const deltas = turnText.splice(0);
        // A word may be split between two pieces, so a finished text goes out in one.
        for (const delta of params.finishText ? [params.finishText(deltas.join(''))].filter(Boolean) : deltas) {
            outcome.textSent = true;
            params.emit({ event: 'delta', data: { text: delta } });
        }
    };

    const bound = () => {
        if (bounded) return;
        bounded = true;
        conversation.push({ role: 'system', content: params.boundMessage ?? ASSISTANT_BOUND_MESSAGE });
    };

    try {
        for (;;) {
            const elapsed = now() - started;
            if (elapsed > ASSISTANT_DEADLINE_MS - ASSISTANT_MIN_CALL_MS) {
                // No time for another call: stop here, the caller adds the "too broad" note.
                outcome.stop = 'bounded';
                outcome.cutOff = true;
                break;
            }
            if (elapsed > ASSISTANT_SOFT_DEADLINE_MS && outcome.toolRounds > 0) bound();
            const toolsAllowed = !bounded;
            const current = params.client.beta.messages.stream({
                model: params.model,
                max_tokens: params.bounds?.maxTokens ?? ASSISTANT_LIMITS.maxTokens,
                system: [{ type: 'text', text: params.system ?? ASSISTANT_SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
                tools: params.tools ?? ASSISTANT_TOOLS,
                tool_choice: toolsAllowed ? { type: 'auto' } : { type: 'none' },
                thinking: { type: 'adaptive' },
                output_config: { effort: params.bounds?.effort ?? 'medium' },
                betas: [REFUSAL_FALLBACK_BETA],
                fallbacks: 'default',
                // Caches the growing conversation between the tool rounds of this question.
                cache_control: { type: 'ephemeral' },
                messages: conversation,
            }, { signal: params.signal }) as unknown as StreamLike;
            stream = current;
            turnText.length = 0;
            current.on('text', (delta: string) => {
                if (delta) turnText.push(delta);
            });
            const message = await current.finalMessage();
            stream = null;
            outcome.completedCalls += 1;
            outcome.model = message.model || params.model;
            addUsage(outcome, outcome.model, message.usage as unknown as Record<string, number | null>);

            if (message.stop_reason === 'tool_use') {
                const calls = toolCallsOf(message.content);
                if (!toolsAllowed || calls.length === 0) {
                    // No tool runs and no turn follows: this text is all the answer there is.
                    flushText();
                    outcome.stop = toolsAllowed ? 'other' : 'bounded';
                    outcome.cutOff = !toolsAllowed;
                    break;
                }
                turnText.length = 0;
                outcome.toolRounds += 1;
                const shown = calls.slice(0, ASSISTANT_LIMITS.maxToolCallsPerRound);
                for (const call of shown) params.emit({ event: 'tool', data: { name: call.name } });
                const results = await runRound(calls, budget, params.executeTool);
                // Diagnostics for the stream: which call was refused and with which code, never values or hints.
                shown.forEach((call, index) => {
                    const result = results[index];
                    const error = result?.is_error ? toolErrorCode({ content: result.content, isError: true }) : null;
                    params.emit({ event: 'tool_result', data: error ? { name: call.name, ok: false, error } : { name: call.name, ok: true } });
                });
                conversation.push({ role: 'assistant', content: echoContent(message.content) });
                conversation.push({ role: 'user', content: results });
                if (outcome.toolRounds >= (params.bounds?.maxToolRounds ?? ASSISTANT_LIMITS.maxToolRounds)
                    || budget.chars >= ASSISTANT_LIMITS.maxToolResultCharsTotal
                    || now() - started > ASSISTANT_SOFT_DEADLINE_MS) {
                    bound();
                }
                continue;
            }
            flushText();
            outcome.maxTokens = message.stop_reason === 'max_tokens';
            if (message.stop_reason === 'refusal') outcome.stop = 'refusal';
            else if (outcome.maxTokens) { outcome.stop = 'bounded'; outcome.cutOff = true; }
            else if (message.stop_reason === 'end_turn' || message.stop_reason === 'stop_sequence') outcome.stop = bounded ? 'bounded' : 'end_turn';
            else outcome.stop = 'other';
            break;
        }
    } catch (error) {
        // A call cut short (abort, network) still cost what it streamed: take the usage it reported so far.
        const partial = stream?.currentMessage;
        // Cut mid-turn (abort, deadline, network): the text so far is a partial answer unless a tool call had begun.
        if (!partial?.content?.some((block) => block.type === 'tool_use')) flushText();
        if (partial?.usage) {
            outcome.model = partial.model || outcome.model;
            addUsage(outcome, outcome.model, partial.usage as unknown as Record<string, number | null>);
        }
        throw new AssistantLoopError(error, outcome);
    }
    return outcome;
}

/**
 * A question counts once a model call has finished or produced something (text reached the user, a tool round ran,
 * output tokens were spent). Only a failure before any model output is free. A completed turn that stopped on max_tokens with
 * no visible text and no tool round is a failure too (the user got nothing).
 */
export function questionCounts(outcome: LoopOutcome, completed: boolean): boolean {
    if (completed && outcome.maxTokens && !outcome.textSent && outcome.toolRounds === 0) return false;
    return outcome.completedCalls > 0 || outcome.textSent || outcome.toolRounds > 0 || outcome.usage.outputTokens > 0;
}
