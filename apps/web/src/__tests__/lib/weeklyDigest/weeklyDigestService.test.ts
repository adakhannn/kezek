/**
 * The weekly digest worker (docs/digest/WEEKLY_DIGEST.md): claim → build → advice under the cost guard → save → deliver,
 * with the database functions faked. A model failure or a refused reservation still sends the digest; a re-run that
 * claims nothing sends nothing; the owner's setting decides the e-mail; provider failures are retried.
 */
import { digestData } from './fixtures';

import { DigestBuildError } from '@/lib/weeklyDigest/weeklyDigestData';
import { ProviderDeliveryError } from '@/lib/notifications/outboxTypes';
import { letterIdempotencyKey, runWeeklyDigest, unsubscribeTokenHash, UNSUBSCRIBE_TOKEN } from '@/lib/weeklyDigest/weeklyDigestService';

jest.mock('@/lib/weeklyDigest/weeklyDigestData', () => ({
    ...jest.requireActual('@/lib/weeklyDigest/weeklyDigestData'),
    buildWeeklyDigestData: jest.fn(),
}));
jest.mock('@/lib/businessRoleApplicationNotificationService', () => ({ getRecipient: jest.fn() }));
jest.mock('@/lib/pushTokens', () => ({ listPushTokens: jest.fn(), removeInvalidPushToken: jest.fn() }));
jest.mock('@/lib/notifications/outboxTransport', () => ({ sendOutboxDelivery: jest.fn() }));
jest.mock('@/lib/senders/telegram', () => ({ sendTelegram: jest.fn() }));
jest.mock('@/lib/env', () => ({
    getEmailFrom: () => 'Kezek <noreply@example.test>', getResendApiKey: () => 're_test', getSiteOrigin: () => 'https://kezek.vercel.app',
}));
jest.mock('@/lib/assistant/assistantConfig', () => ({ cabinetAssistantEnabled: () => false, assistantModel: () => 'claude-opus-5-5' }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const { buildWeeklyDigestData } = jest.requireMock('@/lib/weeklyDigest/weeklyDigestData');
const { getRecipient } = jest.requireMock('@/lib/businessRoleApplicationNotificationService');
const { listPushTokens } = jest.requireMock('@/lib/pushTokens');
const { sendOutboxDelivery } = jest.requireMock('@/lib/notifications/outboxTransport');
const { logError } = jest.requireMock('@/lib/log');
const { sendTelegram } = jest.requireMock('@/lib/senders/telegram');

const CLAIM: { id: string; biz_id: string; week_start: string; lease_token: string; owner_id: string; tz: string; attempts: number; advice: string | null } =
    { id: 'd1', biz_id: 'biz-1', week_start: '2026-12-07', lease_token: 'lease-1', owner_id: 'owner-1', tz: 'Asia/Bishkek', attempts: 0, advice: null };

type Row = { backoff?: boolean; status: string; data: unknown; advice: string | null; channels: string[]; unsubscribe_token: string | null; advice_status: string };

function fakeDb(options: { claims?: Array<typeof CLAIM[]>; reserve?: boolean; emailEnabled?: boolean; pushEnabled?: boolean } = {}) {
    const claims = [...(options.claims ?? [[CLAIM]])];
    const row: Row = { status: 'building', data: null, advice: null, channels: [], unsubscribe_token: null, advice_status: 'none' };
    const calls: Array<[string, Record<string, unknown>]> = [];
    const rpc = jest.fn(async (name: string, args: Record<string, unknown>) => {
        calls.push([name, args]);
        switch (name) {
            case 'weekly_digest_claim': return { data: claims.shift() ?? [], error: null };
            case 'weekly_digest_reserve_advice':
                row.advice_status = options.reserve === false ? 'refused' : 'reserved';
                return { data: options.reserve !== false, error: null };
            case 'weekly_digest_settle_advice': row.advice_status = args.p_status as string; return { data: true, error: null };
            case 'weekly_digest_save':
                row.status = args.p_skip ? 'skipped' : 'pending';
                row.data = args.p_data; row.advice = args.p_advice as string | null; row.unsubscribe_token = args.p_unsubscribe_token as string | null;
                return { data: row.status, error: null };
            case 'weekly_digest_release': row.status = 'building'; return { data: 'building', error: null };
            case 'weekly_digest_claim_deliveries':
                if (row.status !== 'pending' || row.backoff || (args.p_id && args.p_id !== 'd1')) return { data: [], error: null };
                row.status = 'processing';
                return { data: [{ id: 'd1', biz_id: 'biz-1', week_start: '2026-12-07', lease_token: 'lease-2', attempts: 0, unsubscribe_token: row.unsubscribe_token }], error: null };
            case 'weekly_digest_finish_delivery':
                row.channels = [...new Set([...row.channels, ...(args.p_channels as string[])])];
                row.status = args.p_outcome === 'retry' ? 'pending' : args.p_outcome as string;
                row.backoff = args.p_outcome === 'retry'; // next_attempt_at in the future
                return { data: row.status, error: null };
            default: return { data: null, error: { code: 'PGRST202' } };
        }
    });
    const from = jest.fn((table: string) => {
        const chain = {
            select: () => chain, eq: () => chain,
            maybeSingle: async () => {
                if (table === 'weekly_digests') return { data: { id: 'd1', biz_id: 'biz-1', week_start: '2026-12-07', created_at: '2026-12-14T02:05:00Z', data: row.data, advice: row.advice, channels: row.channels }, error: null };
                if (table === 'businesses') return { data: { name: 'Barber X', owner_id: 'owner-1', weekly_digest_email: options.emailEnabled !== false, weekly_digest_push: options.pushEnabled !== false }, error: null };
                if (table === 'profiles') return { data: { preferred_locale: 'ru' }, error: null };
                return { data: null, error: null };
            },
        };
        return chain;
    });
    return { admin: { rpc, from, auth: {} } as never, row, calls };
}

const okFetch = () => jest.fn(async () => new Response('{}', { status: 200 }));
const anthropicWith = (create: jest.Mock) => () => ({ beta: { messages: { create } } }) as never;

describe('weekly digest worker', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        buildWeeklyDigestData.mockResolvedValue({ data: digestData, empty: false });
        getRecipient.mockResolvedValue({ emails: ['owner@example.test'], canReceiveEmail: true, locale: 'ru' });
        listPushTokens.mockResolvedValue([{ user_id: 'owner-1', token: 'ExponentPushToken[abc]' }]);
        sendOutboxDelivery.mockResolvedValue('sent');
    });

    test('builds, writes the advice, records its cost, saves and delivers e-mail and push at once', async () => {
        const db = fakeDb();
        const fetchImpl = okFetch();
        const create = jest.fn().mockResolvedValue({ model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Совет.' }], usage: { input_tokens: 1000, output_tokens: 200 } });
        const result = await runWeeklyDigest(db.admin, { anthropic: anthropicWith(create), fetchImpl });
        expect(result).toMatchObject({ claimed: 1, built: 1, delivered: 1, errors: 0, advice: { written: 1, refused: 0, failed: 0 } });
        // Settled by the reservation (no lease), with the text kept for a later attempt.
        const settle = db.calls.find(([name]) => name === 'weekly_digest_settle_advice')?.[1];
        expect(settle).toMatchObject({ p_status: 'ok', p_input_tokens: 1000, p_output_tokens: 200, p_cost_micro_usd: 8000, p_advice: 'Совет.' });
        expect(settle).not.toHaveProperty('p_lease');
        // The build gets its own day in the business time zone (the next-week load starts there).
        expect(buildWeeklyDigestData).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ weekStart: '2026-12-07', today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }));
        expect(db.row).toMatchObject({ status: 'sent', advice: 'Совет.', channels: ['email', 'push'] });
        expect(db.row.unsubscribe_token).toMatch(UNSUBSCRIBE_TOKEN);
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe('https://api.resend.com/emails');
        const body = JSON.parse(String(init.body));
        expect(body.to).toEqual(['owner@example.test']);
        expect(body.subject).toBe('Итоги недели 7–13.12.2026: Barber X');
        // RFC 8058: the header points at the API route (a mail client POSTs there); the body links to the page.
        expect(body.headers['List-Unsubscribe']).toBe(`<https://kezek.vercel.app/api/weekly-digest/unsubscribe/${db.row.unsubscribe_token}>`);
        expect(body.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
        expect(body.text).toContain(`https://kezek.vercel.app/weekly-digest/unsubscribe/${db.row.unsubscribe_token}`);
        expect(body.html).not.toContain('/api/weekly-digest/unsubscribe/');
        // One key per digest and address, the same on every attempt.
        expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe(letterIdempotencyKey('d1', 'owner@example.test'));
        expect(letterIdempotencyKey('d1', ' Owner@Example.TEST ')).toBe(letterIdempotencyKey('d1', 'owner@example.test'));
        expect(letterIdempotencyKey('d1', 'owner@example.test')).toMatch(/^weekly-digest\/d1\/[0-9a-f]{64}$/);
        expect(sendOutboxDelivery.mock.calls[0][1].payload).toMatchObject({ to: 'ExponentPushToken[abc]', title: 'Итоги недели', data: { type: 'weekly_digest', bizId: 'biz-1' } });
    });

    test('the owner with Telegram linked gets the summary there too (audit P18); a blocked bot is not retried', async () => {
        getRecipient.mockResolvedValue({ emails: [], canReceiveEmail: true, canReceiveTelegram: true, telegramId: 777, locale: 'ru' });
        sendTelegram.mockResolvedValueOnce({});
        const db = fakeDb();
        await runWeeklyDigest(db.admin, { fetchImpl: okFetch() });
        expect(db.row.status).toBe('sent');
        expect([...db.row.channels].sort()).toEqual(['push', 'telegram']);
        const { chatId, text } = sendTelegram.mock.calls[0][0];
        expect(chatId).toBe(777);
        expect(text).toContain('Barber X');
        expect(text).not.toMatch(/<(?!\/?b>)[a-z]/i);

        sendTelegram.mockRejectedValueOnce(new Error('Telegram API error: HTTP 403 — bot was blocked'));
        const blocked = fakeDb();
        await runWeeklyDigest(blocked.admin, { fetchImpl: okFetch() });
        expect(blocked.row).toMatchObject({ status: 'sent', channels: ['push'] });
    });

    test('a model failure never blocks the digest: it goes out without advice, the failed call is recorded', async () => {
        const db = fakeDb();
        const create = jest.fn().mockRejectedValue(Object.assign(new Error('down'), { status: 500 }));
        const result = await runWeeklyDigest(db.admin, { anthropic: anthropicWith(create), fetchImpl: okFetch() });
        expect(result).toMatchObject({ built: 1, delivered: 1, advice: { written: 0, failed: 1 } });
        expect(db.calls.find(([name]) => name === 'weekly_digest_settle_advice')?.[1]).toMatchObject({ p_status: 'failed', p_error: 'api_500' });
        expect(db.row).toMatchObject({ status: 'sent', advice: null });
    });

    test('the cost guard refuses: no model call, the digest still goes out', async () => {
        const db = fakeDb({ reserve: false });
        const create = jest.fn();
        const result = await runWeeklyDigest(db.admin, { anthropic: anthropicWith(create), fetchImpl: okFetch() });
        expect(create).not.toHaveBeenCalled();
        expect(result).toMatchObject({ delivered: 1, advice: { refused: 1 } });
    });

    test('no AI on the deployment: no reservation at all', async () => {
        const db = fakeDb();
        await runWeeklyDigest(db.admin, { fetchImpl: okFetch() });
        expect(db.calls.map(([name]) => name)).not.toContain('weekly_digest_reserve_advice');
        expect(db.row.status).toBe('sent');
    });

    test('a re-run that claims nothing sends nothing (one digest per business and week)', async () => {
        const db = fakeDb({ claims: [] });
        const fetchImpl = okFetch();
        const result = await runWeeklyDigest(db.admin, { fetchImpl });
        expect(result).toMatchObject({ claimed: 0, built: 0, delivered: 0 });
        expect(fetchImpl).not.toHaveBeenCalled();
        expect(buildWeeklyDigestData).not.toHaveBeenCalled();
    });

    test('«Итоги недели на почту» off: push only, no letter', async () => {
        const db = fakeDb({ emailEnabled: false });
        const fetchImpl = okFetch();
        await runWeeklyDigest(db.admin, { fetchImpl });
        expect(fetchImpl).not.toHaveBeenCalled();
        expect(db.row).toMatchObject({ status: 'sent', channels: ['push'] });
    });

    test('«Итоги недели в приложении» off: the letter only, no push', async () => {
        const db = fakeDb({ pushEnabled: false });
        await runWeeklyDigest(db.admin, { fetchImpl: okFetch() });
        expect(sendOutboxDelivery).not.toHaveBeenCalled();
        expect(listPushTokens).not.toHaveBeenCalled();
        expect(db.row).toMatchObject({ status: 'sent', channels: ['email'] });
    });

    test('an advice paid for by an earlier attempt is reused: no reservation, no model call', async () => {
        const db = fakeDb({ claims: [[{ ...CLAIM, advice: 'Старый совет.' }]] });
        const create = jest.fn();
        await runWeeklyDigest(db.admin, { anthropic: anthropicWith(create), fetchImpl: okFetch() });
        expect(create).not.toHaveBeenCalled();
        expect(db.calls.map(([name]) => name)).not.toContain('weekly_digest_reserve_advice');
        expect(db.calls.find(([name]) => name === 'weekly_digest_save')?.[1]).toMatchObject({ p_advice: 'Старый совет.' });
    });

    test('Resend 409 (the same key still in flight) is retried, not given up', async () => {
        const db = fakeDb({ pushEnabled: false });
        const busy = jest.fn(async () => new Response('{"name":"concurrent_idempotent_requests"}', { status: 409 }));
        const result = await runWeeklyDigest(db.admin, { fetchImpl: busy });
        expect(result).toMatchObject({ retried: 1, deliveryFailed: 0 });
        expect(db.row.status).toBe('pending');
    });

    test('push refused for a passing reason is retried; a gone device is final', async () => {
        const transient = fakeDb({ emailEnabled: false });
        sendOutboxDelivery.mockRejectedValue(new ProviderDeliveryError('provider_rate_limited', 'retry', 60));
        expect(await runWeeklyDigest(transient.admin, { fetchImpl: okFetch() })).toMatchObject({ retried: 1 });
        expect(transient.row.status).toBe('pending');

        const gone = fakeDb({ emailEnabled: false });
        sendOutboxDelivery.mockRejectedValue(new ProviderDeliveryError('push_device_not_registered', 'failed'));
        expect(await runWeeklyDigest(gone.admin, { fetchImpl: okFetch() })).toMatchObject({ deliveryFailed: 1, retried: 0 });
    });

    test('nothing to say: the digest is skipped, no advice, no delivery', async () => {
        buildWeeklyDigestData.mockResolvedValue({ data: digestData, empty: true });
        const db = fakeDb();
        const fetchImpl = okFetch();
        const result = await runWeeklyDigest(db.admin, { fetchImpl, anthropic: anthropicWith(jest.fn()) });
        expect(result).toMatchObject({ skipped: 1, delivered: 0 });
        expect(db.calls.find(([name]) => name === 'weekly_digest_save')?.[1]).toMatchObject({ p_skip: true, p_data: null, p_unsubscribe_token: null });
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    test('a provider outage is retried later; the push already sent is not repeated', async () => {
        const db = fakeDb();
        const down = jest.fn(async () => new Response('{}', { status: 503 }));
        const first = await runWeeklyDigest(db.admin, { fetchImpl: down });
        expect(first).toMatchObject({ retried: 1, delivered: 0 });
        expect(db.row).toMatchObject({ status: 'pending', channels: ['push'] });
        const up = okFetch();
        const second = await runWeeklyDigest(fakeDbWith(db), { fetchImpl: up });
        expect(second).toMatchObject({ delivered: 1 });
        expect(sendOutboxDelivery).toHaveBeenCalledTimes(1);
        expect(db.row.channels).toEqual(['push', 'email']);
    });

    test('a build failure is released for the next run, without personal data in the log', async () => {
        buildWeeklyDigestData.mockRejectedValue(new DigestBuildError('lapsed_failed'));
        const db = fakeDb();
        const result = await runWeeklyDigest(db.admin, { fetchImpl: okFetch() });
        expect(result).toMatchObject({ buildFailed: 1, delivered: 0 });
        expect(db.calls.find(([name]) => name === 'weekly_digest_release')?.[1]).toEqual({ p_id: 'd1', p_lease: 'lease-1', p_error: 'lapsed_failed' });
        expect(JSON.stringify(logError.mock.calls)).not.toMatch(/owner@|Айгуль/);
    });

    test('functions missing (migration not applied): reported as unavailable, nothing else runs', async () => {
        const admin = { rpc: jest.fn(async () => ({ data: null, error: { code: 'PGRST202' } })), from: jest.fn() } as never;
        await expect(runWeeklyDigest(admin)).resolves.toMatchObject({ unavailable: true, errors: 0 });
    });

    test('the unsubscribe token: 43 base64url characters, SHA-256 hex stored', () => {
        expect(unsubscribeTokenHash('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    });
});

/** The same fake database for a later run (the row keeps its state, the backoff has passed, no new build is due). */
function fakeDbWith(db: ReturnType<typeof fakeDb>) {
    db.row.backoff = false;
    const rpc = db.admin as unknown as { rpc: jest.Mock; from: jest.Mock };
    return { rpc: rpc.rpc, from: rpc.from, auth: {} } as never;
}
