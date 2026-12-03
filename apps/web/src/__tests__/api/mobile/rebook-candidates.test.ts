import { GET } from '@/app/api/mobile/rebook-candidates/route';
import { createMockRequest, expectErrorResponse, expectSuccessResponse } from '../testHelpers';

jest.mock('@/lib/mobileBookingAuthService', () => ({ resolveMobileBookingAuth: jest.fn() }));
jest.mock('@/lib/rebookCandidates', () => ({
    listRebookCandidates: jest.fn(),
    parseRebookLimit: jest.requireActual('@/lib/rebookCandidates').parseRebookLimit,
}));
jest.mock('@/lib/supabaseHelpers', () => ({
    createSupabaseServerClient: jest.fn(),
    createSupabaseAnonClient: jest.fn(() => ({ kind: 'anon' })),
}));

import { resolveMobileBookingAuth } from '@/lib/mobileBookingAuthService';
import { listRebookCandidates } from '@/lib/rebookCandidates';

const url = 'http://localhost/api/mobile/rebook-candidates';

describe('GET /api/mobile/rebook-candidates', () => {
    beforeEach(() => jest.clearAllMocks());

    test('401 without a signed-in user; the candidates are not read', async () => {
        jest.mocked(resolveMobileBookingAuth).mockResolvedValue({ ok: false, error: 'auth', message: 'Not signed in', status: 401 });
        await expectErrorResponse(await GET(createMockRequest(url, { method: 'GET' })), 401, 'auth');
        expect(listRebookCandidates).not.toHaveBeenCalled();
    });

    test('reads the signed-in client\'s own candidates with the public catalog client and a bounded limit', async () => {
        const client = { from: jest.fn() };
        jest.mocked(resolveMobileBookingAuth).mockResolvedValue({ ok: true, client: client as never, user: { id: 'user-1' } });
        jest.mocked(listRebookCandidates).mockResolvedValue({ ok: true, candidates: [{ booking_id: 'b1' } as never] });

        const res = await GET(createMockRequest(`${url}?limit=99`, { method: 'GET', headers: { Authorization: 'Bearer token' } }));
        const body = await expectSuccessResponse(res, 200);
        expect(body.data).toEqual({ candidates: [{ booking_id: 'b1' }] });
        expect(listRebookCandidates).toHaveBeenCalledWith({ client, anon: { kind: 'anon' }, userId: 'user-1', limit: 10 });
        expect(jest.mocked(resolveMobileBookingAuth).mock.calls[0][0].authorizationHeader).toBe('Bearer token');
    });

    test('a failed read is a 500 without database text', async () => {
        jest.mocked(resolveMobileBookingAuth).mockResolvedValue({ ok: true, client: {} as never, user: { id: 'user-1' } });
        jest.mocked(listRebookCandidates).mockResolvedValue({ ok: false, error: 'internal', status: 500, message: 'Internal error' });
        await expectErrorResponse(await GET(createMockRequest(url, { method: 'GET' })), 500, 'internal');
    });
});
