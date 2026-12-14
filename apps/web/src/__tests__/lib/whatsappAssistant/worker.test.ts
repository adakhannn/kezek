import type { HandleResult } from '@/lib/whatsappAssistant/handler';
import type { InboundLease, WhatsAppPayload } from '@/lib/whatsappAssistant/store';
import { runWhatsAppAssistantWorker } from '@/lib/whatsappAssistant/worker';
import { ProviderDeliveryError } from '@/lib/notifications/outboxTypes';

/*
 * The worker of «Запись через WhatsApp»: replies are stored before the first send (never asked twice), only inside the
 * 24-hour window, and once a reply may have gone out only a send that certainly delivered nothing is retried.
 */

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const reply = (body: string): WhatsAppPayload => ({ messaging_product: 'whatsapp', to: '996555000111', type: 'text', text: { body } });
const lease = (overrides: Partial<InboundLease> = {}): InboundLease => ({
    id: '00000000-0000-4000-8000-000000000101', lease_token: 'token', attempts: 1, phone_hash: 'h'.repeat(64), sender: '+996555000111',
    kind: 'text', message_text: 'Привет', button_id: null, profile_name: null, provider_timestamp: '2026-12-15T05:59:00.000Z', replies: null, ...overrides,
});

function setup(leases: InboundLease[], handled: HandleResult | Error = { status: 'done', outcome: 'answered', replies: [reply('Ответ'), reply('Карточка')] }) {
    let claimedOnce = false;
    const store = {
        claim: jest.fn(async () => {
            if (claimedOnce) return [];
            claimedOnce = true;
            return leases;
        }),
        beginReply: jest.fn(async (_lease: InboundLease, replies: WhatsAppPayload[]) => replies as WhatsAppPayload[] | null),
        finish: jest.fn(async () => undefined),
    };
    const handle = jest.fn(async () => {
        if (handled instanceof Error) throw handled;
        return handled;
    });
    const send = jest.fn(async () => 'wamid.1');
    return { store, handle, send, run: () => runWhatsAppAssistantWorker({ store, handle, send, now: () => 0 }) };
}

test('handles, stores the replies once, sends them in order with stable delivery keys, finishes done', async () => {
    const { store, handle, send, run } = setup([lease()]);
    expect(await run()).toMatchObject({ claimed: 1, replied: 1 });
    expect(handle).toHaveBeenCalledTimes(1);
    expect(store.beginReply).toHaveBeenCalledWith(expect.objectContaining({ id: lease().id }), [reply('Ответ'), reply('Карточка')]);
    expect(send.mock.calls.map(([, delivery]) => (delivery as { delivery_key: string }).delivery_key)).toEqual(['assistant_reply_0', 'assistant_reply_1']);
    expect(store.finish).toHaveBeenCalledWith(expect.anything(), 'done', 'replied');
});

test('a retried message with stored replies is sent again without asking the model', async () => {
    const stored = [reply('Сохранённый ответ')];
    const { handle, send, run } = setup([lease({ replies: stored, attempts: 2 })]);
    await run();
    expect(handle).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith(lease().id, expect.objectContaining({ payload: stored[0] }));
});

test('24-hour window: begin_reply refuses (null) → nothing is sent, the message is ignored', async () => {
    const { store, send, run } = setup([lease()]);
    store.beginReply.mockResolvedValue(null);
    expect(await run()).toMatchObject({ ignored: 1, replied: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(store.finish).toHaveBeenCalledWith(expect.anything(), 'ignored', 'window_closed');
});

test('the handler asks to retry (busy, the database): finished as retry with its delay, nothing stored', async () => {
    const { store, run } = setup([lease()], { status: 'retry', outcome: 'client_busy', replies: [], retryAfter: 30 });
    await run();
    expect(store.beginReply).not.toHaveBeenCalled();
    expect(store.finish).toHaveBeenCalledWith(expect.anything(), 'retry', 'client_busy', 30);
});

test('nothing to say (STOP-ed number): finished as ignored without a send', async () => {
    const { store, send, run } = setup([lease()], { status: 'ignored', outcome: 'opted_out', replies: [] });
    await run();
    expect(send).not.toHaveBeenCalled();
    expect(store.finish).toHaveBeenCalledWith(expect.anything(), 'ignored', 'opted_out');
});

test('the handler throws: retried in a minute, counted as an error', async () => {
    const { store, run } = setup([lease()], new Error('boom'));
    expect(await run()).toMatchObject({ deferred: 1, errors: 1 });
    expect(store.finish).toHaveBeenCalledWith(expect.anything(), 'retry', 'handler_failed', 60);
});

test('send outcomes: rate limit on the first reply → retry; unknown → ambiguous (never resent); a later reply failing → done', async () => {
    const limited = setup([lease()]);
    limited.send.mockRejectedValueOnce(new ProviderDeliveryError('provider_rate_limited', 'retry', 45));
    await limited.run();
    expect(limited.store.finish).toHaveBeenCalledWith(expect.anything(), 'retry', 'provider_rate_limited', 45);

    const unknown = setup([lease()]);
    unknown.send.mockRejectedValueOnce(new Error('socket hang up'));
    await unknown.run();
    expect(unknown.store.finish).toHaveBeenCalledWith(expect.anything(), 'ambiguous', 'provider_outcome_unknown');

    const partial = setup([lease()]);
    partial.send.mockResolvedValueOnce('wamid.1').mockRejectedValueOnce(new ProviderDeliveryError('provider_rate_limited', 'retry', 45));
    await partial.run();
    expect(partial.store.finish).toHaveBeenCalledWith(expect.anything(), 'done', 'partial_reply');
});

test('claims only early in the run and never beyond the cap', async () => {
    const store = {
        claim: jest.fn(async (limit: number) => Array.from({ length: limit }, (_, i) => lease({ id: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}` }))),
        beginReply: jest.fn(async (_l: InboundLease, r: WhatsAppPayload[]) => r as WhatsAppPayload[] | null),
        finish: jest.fn(async () => undefined),
    };
    const result = await runWhatsAppAssistantWorker({
        store, handle: async () => ({ status: 'ignored', outcome: 'x', replies: [] }), send: async () => 'id', now: () => 0, maxMessages: 6,
    });
    expect(result.claimed).toBe(6);
    let clock = 0;
    const late = await runWhatsAppAssistantWorker({
        store, handle: async () => ({ status: 'ignored', outcome: 'x', replies: [] }), send: async () => 'id', now: () => (clock += 40_000),
    });
    expect(late.claimed).toBe(0);
});
