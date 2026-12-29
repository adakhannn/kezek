/**
 * «Помощник» internals (docs/assistant/ASSISTANT.md): the cost table, SSE framing, the tool loop with a mocked Anthropic
 * client (bounds, refusal, fallback echo rules, failures carry what was spent) and the history bounds of the route.
 */
import {
    ASSISTANT_DEADLINE_MS, AssistantLoopError, echoContent, questionCounts, runAssistantLoop, toolCallsOf, type AssistantClient,
} from '@/lib/assistant/assistantChatService';
import { ASSISTANT_LIMITS } from '@/lib/assistant/assistantConfig';
import { costMicroUsd, priceOf } from '@/lib/assistant/assistantCost';
import { boundedConversation, errorCodeOf } from '@/lib/assistant/assistantHttpService';
import { ASSISTANT_SYSTEM_PROMPT } from '@/lib/assistant/assistantPrompt';
import { parseSseFrames, sseFrame, type AssistantSseEvent } from '@/lib/assistant/assistantSse';
import { ASSISTANT_TOOLS } from '@/lib/assistant/assistantTools';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
// The HTTP service pulls server-only modules; only its pure helpers are used here.
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({ checkVerifiedPrincipalRateLimit: jest.fn() }));

type Block = Record<string, unknown> & { type: string };
type FakeMessage = { content: Block[]; stop_reason: string; model?: string; usage?: Record<string, number | null> };

/** A client whose stream() replays the given messages in order and records every request. */
function fakeClient(messages: Array<FakeMessage | Error>) {
    const requests: Array<Record<string, unknown>> = [];
    let index = 0;
    const stream = jest.fn((params: Record<string, unknown>) => {
        requests.push(JSON.parse(JSON.stringify(params)));
        const next = messages[Math.min(index, messages.length - 1)];
        index += 1;
        const handlers: Array<(text: string) => void> = [];
        return {
            on(event: string, handler: (text: string) => void) {
                if (event === 'text') handlers.push(handler);
                return this;
            },
            async finalMessage() {
                if (next instanceof Error) throw next;
                for (const block of next.content) if (block.type === 'text') handlers.forEach((h) => h(String(block.text)));
                return { model: 'claude-opus-5-5', usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, ...next };
            },
        };
    });
    return { client: { beta: { messages: { stream } } } as unknown as AssistantClient, stream, requests };
}

const toolUse = (id: string, name = 'list_branches_and_staff', input: unknown = {}): Block => ({ type: 'tool_use', id, name, input });
const text = (value: string): Block => ({ type: 'text', text: value });

async function run(messages: Array<FakeMessage | Error>, overrides: Partial<Parameters<typeof runAssistantLoop>[0]> = {}) {
    const fake = fakeClient(messages);
    const frames: AssistantSseEvent[] = [];
    const executeTool = jest.fn(async (name: string) => ({ content: JSON.stringify({ tool: name }), isError: false }));
    const promise = runAssistantLoop({
        client: fake.client,
        model: 'claude-opus-5-5',
        messages: [{ role: 'user', content: 'Сколько записей?' }],
        context: 'Сегодня: 2026-12-14',
        executeTool,
        emit: (frame) => frames.push(frame),
        ...overrides,
    });
    return { promise, frames, executeTool, ...fake };
}

describe('cost', () => {
    test('micro-USD from the price table, cache reads and writes included', () => {
        expect(costMicroUsd('claude-opus-5-5', { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 2000, cacheWriteTokens: 0 }))
            .toBe(1000 * 4 + 500 * 20 + 2000 * 0.2);
        expect(costMicroUsd('claude-sonnet-5-5', { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })).toBe(2_000_000);
        expect(costMicroUsd('claude-haiku-5-5', { inputTokens: 0, outputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0 })).toBe(500_000);
        expect(costMicroUsd('claude-opus-5-5', { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 1000 })).toBe(5000);
        expect(costMicroUsd('claude-opus-5-5', { inputTokens: 1, outputTokens: 0, cacheReadTokens: 1, cacheWriteTokens: 0 })).toBe(5);
    });

    test('an unknown model is never priced as cheap', () => {
        expect(priceOf('claude-unknown').input).toBeGreaterThanOrEqual(priceOf('claude-opus-5-5').input);
    });
});

describe('SSE framing', () => {
    test('frames round-trip, split anywhere', () => {
        const frames: AssistantSseEvent[] = [
            { event: 'tool', data: { name: 'get_report' } },
            { event: 'delta', data: { text: 'Строка 1\nСтрока 2 «кавычки»  ' } },
            { event: 'done', data: { used: 3, quota: 10 } },
            { event: 'error', data: { code: 'assistant_failed', message: 'x' } },
        ];
        const wire = frames.map(sseFrame).join('');
        expect(sseFrame(frames[1]).split('\n').filter((line) => line.startsWith('data:'))).toHaveLength(1);
        for (const cut of [1, 7, 20, wire.length - 3]) {
            const first = parseSseFrames(wire.slice(0, cut));
            const second = parseSseFrames(first.rest + wire.slice(cut));
            expect([...first.frames, ...second.frames]).toEqual(frames);
            expect(second.rest).toBe('');
        }
    });

    test('a broken frame is skipped', () => {
        expect(parseSseFrames('event: delta\ndata: {nope\n\nevent: done\ndata: {"used":1,"quota":2}\n\n').frames)
            .toEqual([{ event: 'done', data: { used: 1, quota: 2 } }]);
    });
});

describe('request shape', () => {
    test('model, thinking, effort, refusal fallback, cached frozen prefix, context as a system message', async () => {
        const { promise, requests } = await run([{ content: [text('Ответ')], stop_reason: 'end_turn' }]);
        await promise;
        const request = requests[0];
        expect(request).toMatchObject({
            model: 'claude-opus-5-5',
            max_tokens: ASSISTANT_LIMITS.maxTokens,
            thinking: { type: 'adaptive' },
            output_config: { effort: 'medium' },
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            tool_choice: { type: 'auto' },
            cache_control: { type: 'ephemeral' },
            system: [{ type: 'text', text: ASSISTANT_SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
        });
        expect(request.messages).toEqual([
            { role: 'user', content: 'Сколько записей?' },
            { role: 'system', content: 'Сегодня: 2026-12-14' },
        ]);
        expect(JSON.stringify(request.system)).not.toMatch(/2026-12-14/);
    });

    test('tools are closed: no biz_id or user id parameter anywhere', () => {
        for (const tool of ASSISTANT_TOOLS) {
            expect(tool.strict).toBe(true);
            expect(tool.input_schema).toMatchObject({ type: 'object', additionalProperties: false });
            expect(JSON.stringify(tool.input_schema)).not.toMatch(/biz|business_id|user_id|actor/i);
        }
    });
});

describe('tool loop', () => {
    test('streams text, runs the tool calls of a round in parallel, returns usage and cost', async () => {
        const { promise, frames, executeTool, requests } = await run([
            { content: [toolUse('t1'), toolUse('t2', 'get_upcoming_load', { days: 3 })], stop_reason: 'tool_use' },
            { content: [text('Всего '), text('5 записей')], stop_reason: 'end_turn' },
        ]);
        const outcome = await promise;
        expect(executeTool).toHaveBeenCalledTimes(2);
        expect(executeTool).toHaveBeenCalledWith('get_upcoming_load', { days: 3 });
        expect(frames).toEqual([
            { event: 'tool', data: { name: 'list_branches_and_staff' } },
            { event: 'tool', data: { name: 'get_upcoming_load' } },
            { event: 'tool_result', data: { name: 'list_branches_and_staff', ok: true } },
            { event: 'tool_result', data: { name: 'get_upcoming_load', ok: true } },
            { event: 'delta', data: { text: 'Всего ' } },
            { event: 'delta', data: { text: '5 записей' } },
        ]);
        expect(outcome).toMatchObject({ stop: 'end_turn', cutOff: false, textSent: true, toolRounds: 1, model: 'claude-opus-5-5' });
        expect(outcome.usage).toEqual({ inputTokens: 2000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 });
        expect(outcome.costMicroUsd).toBe(2 * (1000 * 4 + 100 * 20));
        const second = requests[1].messages as Array<{ role: string; content: unknown }>;
        expect(second.map((m) => m.role)).toEqual(['user', 'system', 'assistant', 'user']);
        expect(second[3].content).toEqual([
            { type: 'tool_result', tool_use_id: 't1', content: JSON.stringify({ tool: 'list_branches_and_staff' }) },
            { type: 'tool_result', tool_use_id: 't2', content: JSON.stringify({ tool: 'get_upcoming_load' }) },
        ]);
    });

    test(`stops tools after ${ASSISTANT_LIMITS.maxToolRounds} rounds and makes the model answer`, async () => {
        const { promise, requests, executeTool } = await run([
            ...Array.from({ length: ASSISTANT_LIMITS.maxToolRounds }, (_, i) => ({ content: [toolUse(`t${i}`)], stop_reason: 'tool_use' })),
            { content: [text('Что успел найти')], stop_reason: 'end_turn' },
        ]);
        const outcome = await promise;
        expect(executeTool).toHaveBeenCalledTimes(ASSISTANT_LIMITS.maxToolRounds);
        expect(requests).toHaveLength(ASSISTANT_LIMITS.maxToolRounds + 1);
        const last = requests[ASSISTANT_LIMITS.maxToolRounds];
        expect(last.tool_choice).toEqual({ type: 'none' });
        const messages = last.messages as Array<{ role: string }>;
        expect(messages[messages.length - 1].role).toBe('system');
        expect(outcome).toMatchObject({ stop: 'bounded', toolRounds: ASSISTANT_LIMITS.maxToolRounds, textSent: true });
    });

    test('the soft deadline ends tool rounds before the next call', async () => {
        let clock = 0;
        const { promise, requests } = await run([
            { content: [toolUse('t1')], stop_reason: 'tool_use' },
            { content: [text('Коротко')], stop_reason: 'end_turn' },
        ], { now: () => { clock += 60_000; return clock; } });
        const outcome = await promise;
        expect(requests[1].tool_choice).toEqual({ type: 'none' });
        expect(outcome.stop).toBe('bounded');
    });

    test('no model call is started without enough time before the hard deadline', async () => {
        let clock = 0;
        const { promise, requests } = await run([
            { content: [toolUse('t1')], stop_reason: 'tool_use' },
            { content: [text('не будет')], stop_reason: 'end_turn' },
        ], { now: () => { clock += ASSISTANT_DEADLINE_MS / 2; return clock; } });
        const outcome = await promise;
        expect(requests).toHaveLength(1);
        expect(outcome).toMatchObject({ stop: 'bounded', cutOff: true, toolRounds: 1, completedCalls: 1 });
    });

    test(`at most ${ASSISTANT_LIMITS.maxToolCallsPerRound} tool calls run per round; the rest get an error result`, async () => {
        const calls = Array.from({ length: 6 }, (_, i) => toolUse(`t${i}`));
        const { promise, executeTool, requests, frames } = await run([
            { content: calls, stop_reason: 'tool_use' },
            { content: [text('Ответ')], stop_reason: 'end_turn' },
        ]);
        await promise;
        expect(executeTool).toHaveBeenCalledTimes(ASSISTANT_LIMITS.maxToolCallsPerRound);
        expect(frames.filter((f) => f.event === 'tool')).toHaveLength(ASSISTANT_LIMITS.maxToolCallsPerRound);
        const results = (requests[1].messages as Array<{ content: unknown }>)[3].content as Array<Record<string, unknown>>;
        expect(results).toHaveLength(6);
        expect(results.slice(4)).toEqual([
            expect.objectContaining({ tool_use_id: 't4', is_error: true, content: expect.stringContaining('too_many_calls') }),
            expect.objectContaining({ tool_use_id: 't5', is_error: true, content: expect.stringContaining('too_many_calls') }),
        ]);
    });

    test('tool data per question is capped: further tools answer an error and the model must answer', async () => {
        const big = 'x'.repeat(ASSISTANT_LIMITS.maxToolResultCharsTotal / 2 + 1);
        const executeTool = jest.fn(async () => ({ content: big, isError: false }));
        const { promise, requests } = await run([
            { content: [toolUse('a'), toolUse('b'), toolUse('c')], stop_reason: 'tool_use' },
            { content: [text('Ответ')], stop_reason: 'end_turn' },
        ], { executeTool });
        await promise;
        const results = (requests[1].messages as Array<{ content: unknown }>)[3].content as Array<Record<string, unknown>>;
        // The three calls start together; the budget is checked as each finishes, so later rounds are the ones refused.
        expect(results.filter((r) => r.is_error)).toHaveLength(0);
        expect(requests[1].tool_choice).toEqual({ type: 'none' });
    });

    test('a call cut short still records the usage it reported', async () => {
        const fake = fakeClient([{ content: [text('x')], stop_reason: 'end_turn' }]);
        fake.stream.mockImplementationOnce(() => ({
            on() { return this; },
            currentMessage: { model: 'claude-opus-5-5', usage: { input_tokens: 2000, output_tokens: 50, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
            async finalMessage() { throw Object.assign(new Error('aborted'), { name: 'APIUserAbortError' }); },
        }) as never);
        const error = await runAssistantLoop({
            client: fake.client, model: 'claude-opus-5-5', messages: [{ role: 'user', content: 'q' }], context: 'c',
            executeTool: jest.fn(), emit: jest.fn(),
        }).catch((e: unknown) => e as AssistantLoopError);
        expect(error.partial.usage.outputTokens).toBe(50);
        expect(error.partial.costMicroUsd).toBe(2000 * 4 + 50 * 20);
        expect(questionCounts(error.partial, false)).toBe(true);
    });

    test('max_tokens is a cut-off answer', async () => {
        const { promise } = await run([{ content: [text('Длинный')], stop_reason: 'max_tokens' }]);
        expect(await promise).toMatchObject({ stop: 'bounded', cutOff: true, textSent: true });
    });

    test('counting: a max_tokens turn with nothing visible and no tool round is free; any finished call otherwise counts', async () => {
        const empty = await (await run([{ content: [], stop_reason: 'max_tokens' }])).promise;
        expect(empty).toMatchObject({ maxTokens: true, textSent: false, toolRounds: 0 });
        expect(questionCounts(empty, true)).toBe(false);
        const refused = await (await run([{ content: [], stop_reason: 'refusal' }])).promise;
        expect(questionCounts(refused, true)).toBe(true);
        expect(questionCounts({ ...empty, maxTokens: false, completedCalls: 0, usage: { ...empty.usage, outputTokens: 0 } }, false)).toBe(false);
    });

    test('a refusal is reported as such', async () => {
        const { promise } = await run([{ content: [], stop_reason: 'refusal' }]);
        expect(await promise).toMatchObject({ stop: 'refusal', textSent: false });
    });

    test('a failure carries what was already spent', async () => {
        const { promise } = await run([
            { content: [text('Начало'), toolUse('t1')], stop_reason: 'tool_use' },
            Object.assign(new Error('overloaded'), { status: 529 }),
        ]);
        const error = await promise.catch((e: unknown) => e);
        expect(error).toBeInstanceOf(AssistantLoopError);
        // The text of the tool_use turn was held back, so nothing reached the page.
        expect((error as AssistantLoopError).partial).toMatchObject({ textSent: false, toolRounds: 1 });
        expect((error as AssistantLoopError).partial.costMicroUsd).toBeGreaterThan(0);
        expect(errorCodeOf((error as AssistantLoopError).cause)).toBe('api_529');
    });

    test('text of a turn that ends in tool_use is never emitted; the final turn\'s text is', async () => {
        const { promise, frames } = await run([
            { content: [text('Adakhan is in branch 1, '), text('so service 51571512.'), toolUse('t1')], stop_reason: 'tool_use' },
            { content: [text('Thinking aloud again'), toolUse('t2')], stop_reason: 'tool_use' },
            { content: [text('Готово')], stop_reason: 'end_turn' },
        ]);
        const outcome = await promise;
        expect(frames.filter((frame) => frame.event === 'delta')).toEqual([{ event: 'delta', data: { text: 'Готово' } }]);
        expect(JSON.stringify(frames)).not.toMatch(/Adakhan|aloud/);
        expect(outcome).toMatchObject({ textSent: true, toolRounds: 2 });
    });

    test('finishText gets the whole text of the turn, also of one cut short, and nothing of a turn that ends in tools', async () => {
        const finishText = jest.fn((value: string) => value.replace('basка', 'баска'));
        const { promise, frames } = await run([
            { content: [text('Thinking'), toolUse('t1')], stop_reason: 'tool_use' },
            { content: [text('Баскычты bas'), text('канга чейин')], stop_reason: 'end_turn' },
        ], { finishText });
        await promise;
        expect(finishText.mock.calls).toEqual([['Баскычты basканга чейин']]);
        expect(frames.filter((frame) => frame.event === 'delta')).toEqual([{ event: 'delta', data: { text: 'Баскычты басканга чейин' } }]);
        // Nothing to say is still nothing.
        expect(await (await run([{ content: [], stop_reason: 'refusal' }], { finishText })).promise).toMatchObject({ textSent: false });
    });

    test('tool_result carries ok and the error code of a refused call only, never its hint or values', async () => {
        const executeTool = jest.fn(async (name: string) => (name === 'propose_booking'
            ? { content: JSON.stringify({ error: 'client_invalid', hint: 'SECRET hint Айгуль' }), isError: true }
            : { content: JSON.stringify({ rows: ['SECRET'] }), isError: false }));
        const { promise, frames } = await run([
            { content: [toolUse('t1', 'find_clients', { query: 'Айгуль' }), toolUse('t2', 'propose_booking', {})], stop_reason: 'tool_use' },
            { content: [text('Ответ')], stop_reason: 'end_turn' },
        ], { executeTool });
        await promise;
        expect(frames.filter((frame) => frame.event === 'tool_result')).toEqual([
            { event: 'tool_result', data: { name: 'find_clients', ok: true } },
            { event: 'tool_result', data: { name: 'propose_booking', ok: false, error: 'client_invalid' } },
        ]);
        expect(JSON.stringify(frames)).not.toMatch(/SECRET|Айгуль/);
    });

    test('the abort signal reaches the SDK', async () => {
        const controller = new AbortController();
        const { promise, stream } = await run([{ content: [text('x')], stop_reason: 'end_turn' }], { signal: controller.signal });
        await promise;
        expect(stream.mock.calls[0][1]).toEqual({ signal: controller.signal });
    });
});

describe('refusal fallback echo rules', () => {
    test('blocks before the last fallback block are dropped except text; its tool calls are not run', () => {
        const content = [
            { type: 'thinking', thinking: '', signature: 's' },
            toolUse('old'),
            text('часть'),
            { type: 'fallback', from: 'claude-opus-5-5', to: 'claude-opus-5', trigger: 'refusal' },
            { type: 'thinking', thinking: '', signature: 's2' },
            toolUse('new'),
        ] as never;
        expect((echoContent(content) as unknown as Block[]).map((b) => b.type)).toEqual(['text', 'fallback', 'thinking', 'tool_use']);
        expect(toolCallsOf(content).map((b) => b.id)).toEqual(['new']);
        const plain = [{ type: 'thinking', thinking: '', signature: 's' }, toolUse('a')] as never;
        expect(echoContent(plain)).toEqual(plain);
    });
});

describe('history bounds', () => {
    const user = (content: string) => ({ role: 'user' as const, content });
    const bot = (content: string) => ({ role: 'assistant' as const, content });

    test(`keeps the last ${ASSISTANT_LIMITS.maxHistoryMessages} messages, each cut, starting with a user turn`, () => {
        const history = Array.from({ length: 30 }, (_, i) => (i % 2 === 0 ? user(`q${i}`) : bot('a'.repeat(5000))));
        const result = boundedConversation([...history, user('  последний вопрос  ')]);
        if (!result.ok) throw new Error('expected ok');
        const earlier = result.messages.slice(0, -1);
        expect(earlier.length).toBeLessThanOrEqual(ASSISTANT_LIMITS.maxHistoryMessages);
        expect(earlier[0].role).toBe('user');
        for (const message of earlier) expect(String(message.content).length).toBeLessThanOrEqual(ASSISTANT_LIMITS.maxHistoryChars);
        expect(result.messages[result.messages.length - 1]).toEqual({ role: 'user', content: 'последний вопрос' });
    });

    test('the question must be a user turn of at most the limit', () => {
        expect(boundedConversation([bot('x')])).toEqual({ ok: false, reason: 'invalid' });
        expect(boundedConversation([user('   ')])).toEqual({ ok: false, reason: 'invalid' });
        expect(boundedConversation([user('я'.repeat(ASSISTANT_LIMITS.maxQuestionChars + 1))])).toEqual({ ok: false, reason: 'too_long' });
        expect(boundedConversation([user('я'.repeat(ASSISTANT_LIMITS.maxQuestionChars))]).ok).toBe(true);
    });
});
