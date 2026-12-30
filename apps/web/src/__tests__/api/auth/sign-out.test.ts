/** POST /api/auth/sign-out */
import { POST } from '@/app/api/auth/sign-out/route';
import { createSupabaseClients } from '@/lib/supabaseHelpers';

import { createMockRequest, expectSuccessResponse } from '../testHelpers';

jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseClients: jest.fn() }));

const signOut = jest.fn();
const open = (session: { access_token: string } | null) => jest.mocked(createSupabaseClients).mockResolvedValue({
    supabase: { auth: { getSession: async () => ({ data: { session }, error: null }) } }, admin: { auth: { admin: { signOut } } },
} as never);
const post = () => POST(createMockRequest('http://localhost/api/auth/sign-out', { method: 'POST' }));

beforeEach(() => signOut.mockReset().mockResolvedValue({ data: null, error: null }));

test.each([[{ access_token: 'theirs' }, 1], [null, 0]])('ends the session, if there is one, and the browser forgets it: %j', async (session, asked) => {
    open(session);
    const response = await post();
    expect(await expectSuccessResponse(response, 200)).toHaveProperty('message', 'Выход выполнен');
    expect(signOut).toHaveBeenCalledTimes(asked);
    expect(response.headers.get('set-cookie')).toMatch(/sb-test-auth-token=;/);
});

test('Supabase Auth refuses: the person is signed out here all the same', async () => {
    open({ access_token: 'theirs' });
    signOut.mockResolvedValue({ data: null, error: { status: 500, message: 'broken' } });
    const response = await post();
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toMatch(/sb-test-auth-token=;/);
});
