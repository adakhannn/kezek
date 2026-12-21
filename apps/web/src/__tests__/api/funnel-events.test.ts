import fs from 'node:fs';
import path from 'node:path';

import { POST } from '@/app/api/funnel-events/route';
import { resolveOptionalRequestUser } from '@/lib/requestAuthContext';
import { __resetSharedCountersForTests } from '@/lib/rateLimitShared';
import { getServiceClient } from '@/lib/supabaseService';
import { __resetTelemetryApprovalCacheForTests } from '@/lib/telemetryIngest';

import { createMockRequest, expectErrorResponse, expectSuccessResponse } from './testHelpers';

jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/requestAuthContext', () => ({ resolveOptionalRequestUser: jest.fn() }));
jest.mock('@/lib/env', () => ({ ...jest.requireActual('@/lib/env'), isSupabaseServiceRoleConfigured: () => true }));

const BIZ = '123e4567-e89b-42d3-a456-426614174000';
const event = (overrides: Record<string, unknown> = {}) => ({
    event_type: 'branch_select',
    source: 'public',
    biz_id: BIZ,
    branch_id: '123e4567-e89b-42d3-a456-426614174001',
    session_id: 'session_1731900000000_abc123',
    timestamp: '2026-11-18T10:00:00.000Z',
    ...overrides,
});
const post = (body: unknown, headers?: Record<string, string>) =>
    POST(createMockRequest('http://localhost/api/funnel-events', { method: 'POST', body, headers }));

describe('/api/funnel-events (API-09)', () => {
    const insert = jest.fn();
    const rpc = jest.fn();
    const staffLimit = jest.fn();
    const approved = jest.fn();

    beforeEach(() => {
        jest.clearAllMocks();
        __resetSharedCountersForTests();
        __resetTelemetryApprovalCacheForTests();
        approved.mockResolvedValue({ data: [{ id: BIZ }], error: null });
        const businesses = { select: () => businesses, eq: () => businesses, limit: approved };
        insert.mockResolvedValue({ error: null });
        rpc.mockResolvedValue({ data: false, error: null });
        staffLimit.mockResolvedValue({ data: [], error: null });
        const staffChain = { eq: () => staffChain, limit: staffLimit };
        (getServiceClient as jest.Mock).mockReturnValue({
            from: jest.fn((table: string) => (table === 'staff' ? { select: () => staffChain } : table === 'businesses' ? businesses : { insert })),
            rpc,
        });
        (resolveOptionalRequestUser as jest.Mock).mockResolvedValue(null);
    });

    test('the route is rate limited with the telemetry budget under its own template', () => {
        const source = fs.readFileSync(path.join(__dirname, '..', '..', 'app/api/funnel-events/route.ts'), 'utf8');
        expect(source).toMatch(/withRateLimit\(req, RateLimitConfigs\.telemetry,/);
        expect(source).toContain("'/api/funnel-events'");
    });

    test('a public event is saved with the database time, not the client timestamp', async () => {
        const res = await post(event());
        await expectSuccessResponse(res, 200);
        expect(insert).toHaveBeenCalledWith(expect.not.objectContaining({ created_at: expect.anything() }));
        expect(insert).toHaveBeenCalledWith(expect.objectContaining({ event_type: 'branch_select', session_id: 'session_1731900000000_abc123' }));
    });

    test.each([
        ['an unknown event type', { event_type: 'invalid' }],
        ['booking_success without the booking', { event_type: 'booking_success', booking_id: null }],
        ['nested metadata', { metadata: { deep: { secret: 1 } } }],
        ['too many services', { service_ids: Array.from({ length: 21 }, () => BIZ) }],
        ['a session id with spaces', { session_id: 'not a session' }],
        ['a slot that is not a time', { slot_start_at: 'tomorrow' }],
    ])('rejects %s', async (_label, overrides) => {
        await expectErrorResponse(await post(event(overrides)), 400, 'validation');
        expect(insert).not.toHaveBeenCalled();
    });

    test('only JSON is accepted and the body is bounded', async () => {
        const plain = new Request('http://localhost/api/funnel-events', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(event()) });
        await expectErrorResponse(await POST(plain), 415, 'validation');
        await expectErrorResponse(await post(event({ referrer: 'x'.repeat(5000) })), 413, 'validation');
        expect(insert).not.toHaveBeenCalled();
    });

    test('a batch: every event checked and stored, the answer counts them (audit A14)', async () => {
        const res = await post({ events: [event(), event({ event_type: 'service_select' }), event({ event_type: 'booking_success', booking_id: '123e4567-e89b-42d3-a456-426614174010' })] });
        expect(await res.json()).toEqual({ ok: true, data: { stored: 2, skipped: 1 } });
        expect(insert).toHaveBeenCalledTimes(2);
        // One request, one approval read for the business.
        expect(approved).toHaveBeenCalledTimes(1);
    });

    test('a batch is refused whole when one event is invalid, empty or too long', async () => {
        const bad = await post({ events: [event(), event({ event_type: 'invalid' })] });
        expect(bad.status).toBe(400);
        expect(JSON.stringify(await bad.json())).toContain('events.1.event_type');
        await expectErrorResponse(await post({ events: [] }), 400, 'validation');
        await expectErrorResponse(await post({ events: Array.from({ length: 11 }, () => event()) }), 400, 'validation');
        await expectErrorResponse(await post({ events: [event(), event({ referrer: 'x'.repeat(5000) })] }), 413, 'validation');
        expect(insert).not.toHaveBeenCalled();
    });

    test('a database failure is reported without the database text', async () => {
        insert.mockResolvedValue({ error: { code: 'XX000', message: 'relation funnel_events is broken at 10.0.0.5' } });
        const res = await post(event());
        expect(res.status).toBe(500);
        expect(JSON.stringify(await res.json())).not.toContain('10.0.0.5');
    });

    test('quickdesk events need a member of that business', async () => {
        await expectErrorResponse(await post(event({ source: 'quickdesk' })), 403, 'forbidden');

        (resolveOptionalRequestUser as jest.Mock).mockResolvedValue({ id: 'stranger' });
        await expectErrorResponse(await post(event({ source: 'quickdesk' })), 403, 'forbidden');

        rpc.mockResolvedValue({ data: true, error: null });
        await expectSuccessResponse(await post(event({ source: 'quickdesk', session_id: 'session_manager' })), 200);
        expect(rpc).toHaveBeenCalledWith('finance_can_manage_business', { p_actor_id: 'stranger', p_biz_id: BIZ });

        rpc.mockResolvedValue({ data: false, error: null });
        staffLimit.mockResolvedValue({ data: [{ id: 'staff-1' }], error: null });
        await expectSuccessResponse(await post(event({ source: 'quickdesk', session_id: 'session_master' })), 200);

        rpc.mockResolvedValue({ data: null, error: { message: 'timeout' } });
        expect((await post(event({ source: 'quickdesk' }))).status).toBe(503);
        expect(insert).toHaveBeenCalledTimes(2);
    });
});

describe('/api/funnel-events flood guards (security package 1)', () => {
    const insert = jest.fn();
    const approved = jest.fn();
    beforeEach(() => {
        jest.clearAllMocks();
        __resetSharedCountersForTests();
        __resetTelemetryApprovalCacheForTests();
        insert.mockResolvedValue({ error: null });
        approved.mockResolvedValue({ data: [{ id: BIZ }], error: null });
        const businesses = { select: () => businesses, eq: () => businesses, limit: approved };
        (getServiceClient as jest.Mock).mockReturnValue({ from: jest.fn((table: string) => (table === 'businesses' ? businesses : { insert })), rpc: jest.fn() });
        (resolveOptionalRequestUser as jest.Mock).mockResolvedValue(null);
    });

    test('an identical event of a session is stored once per 10 minutes', async () => {
        for (let i = 0; i < 4; i += 1) expect(await (await post(event())).json()).toEqual(i === 0 ? { ok: true } : { ok: true, data: { skipped: true } });
        expect(insert).toHaveBeenCalledTimes(1);
        await post(event({ session_id: 'session_other' }));
        expect(insert).toHaveBeenCalledTimes(2);
    });

    test('a public booking_success from the browser is not stored: the server records it with the booking', async () => {
        const body = await (await post(event({ event_type: 'booking_success', booking_id: '123e4567-e89b-42d3-a456-426614174010' }))).json();
        expect(body).toEqual({ ok: true, data: { skipped: true } });
        expect(insert).not.toHaveBeenCalled();
    });

    test('public events of a business that is not approved are dropped silently', async () => {
        approved.mockResolvedValue({ data: [], error: null });
        expect(await (await post(event())).json()).toEqual({ ok: true, data: { skipped: true } });
        expect(insert).not.toHaveBeenCalled();
    });

    test('a long user agent and referrer are stored shortened, the referrer without its query', async () => {
        await post(event({ user_agent: 'u'.repeat(500), referrer: 'https://kezek.vercel.app/b/salon?phone=+996555&x=1' }));
        expect(insert).toHaveBeenCalledWith(expect.objectContaining({ user_agent: 'u'.repeat(256), referrer: 'https://kezek.vercel.app/b/salon' }));
    });
});
