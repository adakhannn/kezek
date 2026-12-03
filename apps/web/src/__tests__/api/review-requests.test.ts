/**
 * @jest-environment node
 */
import { createMockRequest, expectErrorResponse, expectSuccessResponse } from './testHelpers';

import { POST as optOut } from '@/app/api/review-requests/opt-out/route';
import { POST as submit } from '@/app/api/review-requests/submit/route';
import { POST as view } from '@/app/api/review-requests/view/route';
import { withRateLimit } from '@/lib/rateLimit';
import { createReviewToken, hashReviewToken } from '@/lib/reviewRequests/reviewToken';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
const { getServiceClient } = jest.requireMock('@/lib/supabaseService');

const rpc = jest.fn();
const { token } = createReviewToken();
const hash = hashReviewToken(token);
const request = (path: string, body: unknown, ip = '203.0.113.10') =>
    createMockRequest(`http://localhost/api/review-requests/${path}`, { method: 'POST', body, headers: { 'x-forwarded-for': ip } });

beforeEach(() => {
    jest.clearAllMocks();
    getServiceClient.mockReturnValue({ rpc });
});

describe('POST /api/review-requests/view', () => {
    test('an open link: what the page shows, read by the token hash only', async () => {
        rpc.mockResolvedValue({ data: {
            state: 'open', booking_id: 'b-1', start_at: '2034-01-01T08:00:00Z', end_at: '2034-01-01T09:00:00Z', timezone: 'Asia/Bishkek',
            business_name: 'Barber', branch_name: 'Центр', staff_name: 'Азамат', service: { name_ru: 'Стрижка', name_ky: null, name_en: 'Haircut' },
        }, error: null });
        const body = await expectSuccessResponse(await view(request('view', { token })));
        expect(body.data).toEqual({
            state: 'open', bookingId: 'b-1', startAt: '2034-01-01T08:00:00Z', endAt: '2034-01-01T09:00:00Z', timezone: 'Asia/Bishkek',
            businessName: 'Barber', branchName: 'Центр', staffName: 'Азамат', service: { name_ru: 'Стрижка', name_ky: null, name_en: 'Haircut' },
        });
        expect(rpc).toHaveBeenCalledWith('review_request_by_token', { p_token_hash: hash });
        expect(JSON.stringify(rpc.mock.calls)).not.toContain(token);
    });

    test.each(['short', `${token}x`, 'a'.repeat(43).replace(/a$/, '!')])('a malformed token %j is the same generic invalid state, no database call', async (bad) => {
        const body = await expectSuccessResponse(await view(request('view', { token: bad })));
        expect(body.data).toEqual({ state: 'invalid' });
        expect(rpc).not.toHaveBeenCalled();
    });

    test('an unknown or expired token is {state:"invalid"} and nothing else', async () => {
        rpc.mockResolvedValue({ data: { state: 'invalid' }, error: null });
        expect((await expectSuccessResponse(await view(request('view', { token })))).data).toEqual({ state: 'invalid' });
    });

    test('a database error is a generic 500, never the raw error', async () => {
        rpc.mockResolvedValue({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout', details: 'x', hint: null } });
        const response = await view(request('view', { token }));
        expect(response.status).toBe(500);
        expect(JSON.stringify(await response.json())).not.toContain('statement timeout');
    });

    test('the body is validated (strict, token as a string)', async () => {
        await expectErrorResponse(await view(request('view', { token, extra: 1 })), 400, 'validation');
        await expectErrorResponse(await view(request('view', { token: 5 })), 400, 'validation');
        expect(rpc).not.toHaveBeenCalled();
    });
});

describe('POST /api/review-requests/submit', () => {
    test('writes the review through the token function with a trimmed comment', async () => {
        rpc.mockResolvedValue({ data: { state: 'submitted' }, error: null });
        const body = await expectSuccessResponse(await submit(request('submit', { token, rating: 5, comment: '  Отлично  ' })));
        expect(body.data).toEqual({ state: 'submitted' });
        expect(rpc).toHaveBeenCalledWith('submit_review_by_token', { p_token_hash: hash, p_rating: 5, p_comment: 'Отлично' });
    });

    test('an empty comment is none; the booking already reviewed is reported as reviewed', async () => {
        rpc.mockResolvedValue({ data: { state: 'reviewed' }, error: null });
        expect((await expectSuccessResponse(await submit(request('submit', { token, rating: 3, comment: '   ' })))).data).toEqual({ state: 'reviewed' });
        expect(rpc).toHaveBeenCalledWith('submit_review_by_token', { p_token_hash: hash, p_rating: 3, p_comment: null });
    });

    test.each([
        [{ token, rating: 0 }], [{ token, rating: 6 }], [{ token, rating: 4.5 }], [{ token, rating: '5' }], [{ token }],
        [{ token, rating: 5, comment: 'я'.repeat(1001) }], [{ token, rating: 5, booking_id: 'b-1' }],
    ])('rejects %j before any write', async (input) => {
        await expectErrorResponse(await submit(request('submit', input)), 400, 'validation');
        expect(rpc).not.toHaveBeenCalled();
    });

    test('1000 characters after trimming are accepted', async () => {
        rpc.mockResolvedValue({ data: { state: 'submitted' }, error: null });
        await expectSuccessResponse(await submit(request('submit', { token, rating: 4, comment: ` ${'я'.repeat(1000)} ` })));
        expect(rpc.mock.calls[0][1].p_comment).toHaveLength(1000);
    });

    test('an invalid link gives the generic state without a database call', async () => {
        expect((await expectSuccessResponse(await submit(request('submit', { token: 'nope', rating: 5 })))).data).toEqual({ state: 'invalid' });
        expect(rpc).not.toHaveBeenCalled();
    });

    test('anonymous routes use the per-address limiter: submit and opt-out 10, view 60 a minute', async () => {
        rpc.mockResolvedValue({ data: { state: 'invalid' }, error: null });
        await submit(request('submit', { token, rating: 5 }));
        await optOut(request('opt-out', { token }));
        await view(request('view', { token }));
        const calls = jest.mocked(withRateLimit).mock.calls.map(([, config, , route]) => [route, config.maxRequests, config.windowMs, Boolean(config.perSession)]);
        expect(calls).toEqual([
            ['/api/review-requests/submit', 10, 60000, false],
            ['/api/review-requests/opt-out', 10, 60000, false],
            ['/api/review-requests/view', 60, 60000, false],
        ]);
    });
});

describe('POST /api/review-requests/opt-out', () => {
    test('records «Больше не присылать» by the token hash', async () => {
        rpc.mockResolvedValue({ data: { state: 'opted_out' }, error: null });
        expect((await expectSuccessResponse(await optOut(request('opt-out', { token })))).data).toEqual({ state: 'opted_out' });
        expect(rpc).toHaveBeenCalledWith('opt_out_review_requests_by_token', { p_token_hash: hash });
    });

    test('an invalid link is the generic state', async () => {
        rpc.mockResolvedValue({ data: { state: 'invalid' }, error: null });
        expect((await expectSuccessResponse(await optOut(request('opt-out', { token })))).data).toEqual({ state: 'invalid' });
    });
});
