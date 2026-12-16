/**
 * The advice line of the weekly digest: aggregates only go to the model (no client or master names), the request uses
 * the assistant's model setup, refusals / errors / empty answers come back as codes and never throw.
 */
import { digestData } from './fixtures';

import { adviceFacts, cleanAdvice, DIGEST_ADVICE_SYSTEM_PROMPT, writeDigestAdvice } from '@/lib/weeklyDigest/weeklyDigestAdvice';

const week = { from: '2026-12-07', to: '2026-12-13' };
const clientWith = (create: jest.Mock) => ({ beta: { messages: { create } } }) as never;

describe('weekly digest advice', () => {
    test('facts are numbers only: no names reach the model', () => {
        const facts = JSON.stringify(adviceFacts(digestData, week));
        expect(facts).not.toMatch(/Айгуль|Азамат|Нурбек|Мира|s1|s2/);
        expect(facts).toContain('15400');
        expect(facts).toMatch(/overdue_regular_clients":5/);
    });

    test('a week without finance: the model is told it was not counted, not a zero', () => {
        const facts = JSON.stringify(adviceFacts({ ...digestData, money: { locked: true, required_plan: null }, finance_off: { off_now: true, whole: true, periods: [] } }, week));
        expect(facts).toContain('the owner switched finance off');
        expect(facts).not.toContain('not shown on this plan');
    });

    test('request: cached frozen system prompt, adaptive thinking, low effort, fallbacks; usage and cost recorded', async () => {
        const create = jest.fn().mockResolvedValue({
            model: 'claude-opus-5-5', stop_reason: 'end_turn',
            content: [{ type: 'thinking', text: '' }, { type: 'text', text: '**Мира** свободна —   предложите её время.' }],
            usage: { input_tokens: 1500, output_tokens: 300, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        });
        const outcome = await writeDigestAdvice(clientWith(create), { model: 'claude-opus-5-5', locale: 'ru', data: digestData, week });
        expect(outcome).toMatchObject({ text: 'Мира свободна — предложите её время.', error: null, usage: { inputTokens: 1500, outputTokens: 300 } });
        expect(outcome.costMicroUsd).toBe(1500 * 4 + 300 * 20);
        const [body, options] = create.mock.calls[0];
        expect(body).toMatchObject({
            model: 'claude-opus-5-5', max_tokens: 1024, thinking: { type: 'adaptive' }, output_config: { effort: 'low' }, fallbacks: 'default',
            system: [{ type: 'text', text: DIGEST_ADVICE_SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
        });
        expect(body.messages[0].content).toContain('Language: Russian');
        expect(options).toMatchObject({ maxRetries: 1 });
    });

    test.each([
        [{ model: 'm', stop_reason: 'refusal', content: [], usage: { input_tokens: 10, output_tokens: 0 } }, 'refusal'],
        [{ model: 'm', stop_reason: 'max_tokens', content: [{ type: 'thinking', text: '' }], usage: {} }, 'max_tokens'],
        [{ model: 'm', stop_reason: 'end_turn', content: [{ type: 'text', text: '  ' }], usage: {} }, 'empty'],
    ])('no text: %j → %s', async (message, code) => {
        const outcome = await writeDigestAdvice(clientWith(jest.fn().mockResolvedValue(message)), { model: 'm', locale: 'en', data: digestData, week });
        expect(outcome.text).toBeNull();
        expect(outcome.error).toBe(code);
    });

    test('an API error never throws', async () => {
        const create = jest.fn().mockRejectedValue(Object.assign(new Error('overloaded'), { status: 529 }));
        await expect(writeDigestAdvice(clientWith(create), { model: 'm', locale: 'ky', data: digestData, week }))
            .resolves.toMatchObject({ text: null, error: 'api_529', costMicroUsd: 0 });
    });

    test('cleanAdvice caps the length on a sentence end', () => {
        const long = `${'Первое предложение. '.repeat(40)}`;
        const cleaned = cleanAdvice(long) ?? '';
        expect(cleaned.length).toBeLessThanOrEqual(600);
        expect(cleaned.endsWith('.')).toBe(true);
    });
});
