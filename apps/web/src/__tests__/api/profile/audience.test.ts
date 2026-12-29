/**
 * POST /api/profile/audience (docs/AUDIENCE_SPLIT.md): the signed-in client's catalog side, from the web
 * cookie session or the mobile Bearer token.
 */
import { createClient } from '@supabase/supabase-js';

import { POST } from '@/app/api/profile/audience/route';
import { createMockRequest, createMockSupabase, expectErrorResponse, expectSuccessResponse } from '../testHelpers';

import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';

jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({
    createSupabaseServerClient: jest.fn(),
    createSupabaseAdminClient: jest.fn(),
}));

function adminMock(result: { error: unknown } = { error: null }) {
    const eq = jest.fn().mockResolvedValue(result);
    const update = jest.fn(() => ({ eq }));
    const from = jest.fn(() => ({ update }));
    return { client: { from }, from, update, eq };
}

const request = (body: unknown, headers?: Record<string, string>) =>
    createMockRequest('http://localhost/api/profile/audience', { method: 'POST', body, headers });

describe('/api/profile/audience', () => {
    const session = createMockSupabase();
    let admin: ReturnType<typeof adminMock>;

    beforeEach(() => {
        jest.clearAllMocks();
        admin = adminMock();
        (createSupabaseServerClient as jest.Mock).mockResolvedValue(session);
        (createSupabaseAdminClient as jest.Mock).mockReturnValue(admin.client);
        session.auth.getUser.mockResolvedValue({ data: { user: { id: 'user-a' } }, error: null });
    });

    test('401 without a session, and nothing is written', async () => {
        session.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });

        await expectErrorResponse(await POST(request({ audience: 'men' })), 401, 'auth');
        expect(admin.from).not.toHaveBeenCalled();
    });

    test.each([[{ audience: '' }], [{ audience: 'kids' }], [{}], [{ audience: 1 }], [['men']], ['not json']])('400 invalid_audience for %j', async (body) => {
        await expectErrorResponse(await POST(request(body)), 400, 'invalid_audience');
        expect(admin.from).not.toHaveBeenCalled();
    });

    // null is «Всем» of the app builds before 29 December 2026: a choice, not an empty profile (B-098).
    test.each([['women', 'women'], ['men', 'men'], ['all', 'all'], [null, 'all']])('200 for %p saves %p on the caller\'s own profile only', async (audience, saved) => {
        const res = await POST(request({ audience, id: 'user-b', full_name: 'X' }));

        expect((await expectSuccessResponse(res)).audience).toBe(saved);
        expect(admin.from).toHaveBeenCalledWith('profiles');
        expect(admin.update).toHaveBeenCalledWith({ audience: saved });
        expect(admin.eq).toHaveBeenCalledWith('id', 'user-a');
    });

    test('a failed update is a 500, not a silent success', async () => {
        admin = adminMock({ error: { message: 'synthetic failure' } });
        (createSupabaseAdminClient as jest.Mock).mockReturnValue(admin.client);

        await expectErrorResponse(await POST(request({ audience: 'women' })), 500, 'internal');
    });

    test('a mobile Bearer token names the profile; the cookie session is not read', async () => {
        const bearer = createMockSupabase();
        bearer.auth.getUser.mockResolvedValue({ data: { user: { id: 'mobile-user' } }, error: null });
        jest.mocked(createClient).mockReturnValue(bearer as never);

        const res = await POST(request({ audience: 'men' }, { Authorization: 'Bearer token-1' }));

        expect((await expectSuccessResponse(res)).audience).toBe('men');
        expect(createSupabaseServerClient).not.toHaveBeenCalled();
        expect(admin.eq).toHaveBeenCalledWith('id', 'mobile-user');
    });
});
