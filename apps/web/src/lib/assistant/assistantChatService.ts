import type Anthropic from '@anthropic-ai/sdk';

import { ASSISTANT_LIMITS } from '@/lib/assistant/assistantConfig';
import { costMicroUsd, emptyUsage, type AssistantUsage } from '@/lib/assistant/assistantCost';
import { ASSISTANT_BOUND_MESSAGE, ASSISTANT_SYSTEM_PROMPT } from '@/lib/assistant/assistantPrompt';
import type { AssistantSseEvent } from '@/lib/assistant/assistantSse';
import { ASSISTANT_TOOLS, type ToolResult } from '@/lib/assistant/assistantTools';

/**
 * The tool loop of one question (docs/assistant/ASSISTANT.md §Model): Messages API (beta namespace for the server-side
 * refusal fallback), our own read-only tools run here, streamed text forwarded as `delta` events. The system prompt and
 * the tool definitions are the frozen, cached prefix; the per-question context is a mid-conversation system message.
 * Bounds: at most ASSISTANT_LIMITS.maxToolRounds tool rounds, max_tokens per call, a wall-clock deadline; when one is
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
    /** The answer stopped at a bound (max_tokens, or tools asked for after the last round) rather than finishing. */
    cutOff: boolean;
    /** Some answer text reached the client. */
    textSent: boolean;
    toolRounds: number;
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

/** Wall-clock budget of the model calls of one question (the route allows 300 s). */
export const ASSISTANT_DEADLINE_MS = 200_000;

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

export async function runAssistantLoop(params: {
    client: AssistantClient;
    model: string;
    /** History (alternating, first is user) ending with the question. */
    messages: BetaMessageParam[];
    /** Per-question context (today, business, answer language). */
    context: string;
    executeTool: (name: string, input: unknown) => Promise<ToolResult>;
    emit: (frame: AssistantSseEvent) => void;
    signal?: AbortSignal;
    now?: () => number;
}): Promise<LoopOutcome> {
    const now = params.now ?? Date.now;
    const started = now();
    const conversation: BetaMessageParam[] = [...params.messages, { role: 'system', content: params.context }];
    const outcome: LoopOutcome = { stop: 'other', cutOff: false, textSent: false, toolRounds: 0, usage: emptyUsage(), costMicroUsd: 0, model: params.model };
    let bounded = false;

    try {
        for (;;) {
            const toolsAllowed = !bounded;
            const stream = params.client.beta.messages.stream({
                model: params.model,
                max_tokens: ASSISTANT_LIMITS.maxTokens,
                system: [{ type: 'text', text: ASSISTANT_SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
                tools: ASSISTANT_TOOLS,
                tool_choice: toolsAllowed ? { type: 'auto' } : { type: 'none' },
                thinking: { type: 'adaptive' },
                output_config: { effort: 'medium' },
                betas: [REFUSAL_FALLBACK_BETA],
                fallbacks: 'default',
                // Caches the growing conversation between the tool rounds of this question.
                cache_control: { type: 'ephemeral' },
                messages: conversation,
            }, { signal: params.signal });
            stream.on('text', (delta: string) => {
                if (!delta) return;
                outcome.textSent = true;
                params.emit({ event: 'delta', data: { text: delta } });
            });
            const message = await stream.finalMessage();

            const usage: AssistantUsage = {
                inputTokens: message.usage?.input_tokens ?? 0,
                outputTokens: message.usage?.output_tokens ?? 0,
                cacheReadTokens: message.usage?.cache_read_input_tokens ?? 0,
                cacheWriteTokens: message.usage?.cache_creation_input_tokens ?? 0,
            };
            outcome.model = message.model || params.model;
            outcome.usage.inputTokens += usage.inputTokens;
            outcome.usage.outputTokens += usage.outputTokens;
            outcome.usage.cacheReadTokens += usage.cacheReadTokens;
            outcome.usage.cacheWriteTokens += usage.cacheWriteTokens;
            outcome.costMicroUsd += costMicroUsd(outcome.model, usage);

            if (message.stop_reason === 'tool_use') {
                const calls = toolCallsOf(message.content);
                if (!toolsAllowed || calls.length === 0) {
                    outcome.stop = toolsAllowed ? 'other' : 'bounded';
                    outcome.cutOff = !toolsAllowed;
                    break;
                }
                outcome.toolRounds += 1;
                for (const call of calls) params.emit({ event: 'tool', data: { name: call.name } });
                const results = await Promise.all(calls.map(async (call): Promise<BetaToolResultBlockParam> => {
                    const result = await params.executeTool(call.name, call.input);
                    return { type: 'tool_result', tool_use_id: call.id, content: result.content, ...(result.isError ? { is_error: true } : {}) };
                }));
                conversation.push({ role: 'assistant', content: echoContent(message.content) });
                conversation.push({ role: 'user', content: results });
                if (outcome.toolRounds >= ASSISTANT_LIMITS.maxToolRounds || now() - started > ASSISTANT_DEADLINE_MS) {
                    bounded = true;
                    conversation.push({ role: 'system', content: ASSISTANT_BOUND_MESSAGE });
                }
                continue;
            }
            if (message.stop_reason === 'refusal') outcome.stop = 'refusal';
            else if (message.stop_reason === 'max_tokens') { outcome.stop = 'bounded'; outcome.cutOff = true; }
            else if (message.stop_reason === 'end_turn' || message.stop_reason === 'stop_sequence') outcome.stop = bounded ? 'bounded' : 'end_turn';
            else outcome.stop = 'other';
            break;
        }
    } catch (error) {
        throw new AssistantLoopError(error, outcome);
    }
    return outcome;
}
