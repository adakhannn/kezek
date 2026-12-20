/** A Bearer session of the app is recognised: a real token nearly always holds an «s», which the check once refused. */
import { resolveOptionalRequestUser } from '@/lib/requestAuthContext';

jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));
jest.mock('@/lib/env', () => ({ getSupabaseUrl: () => 'http://localhost', getSupabaseAnonKey: () => 'anon' }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logDebug: jest.fn() }));

const { createClient } = jest.requireMock('@supabase/supabase-js');
const { createSupabaseServerClient } = jest.requireMock('@/lib/supabaseHelpers');
const answer = (id: string) => ({ auth: { getUser: async () => ({ data: { user: { id } }, error: null }) } });
const ask = (authorization?: string) => resolveOptionalRequestUser(new Request('http://localhost/x', { headers: authorization ? { Authorization: authorization } : {} }));

beforeEach(() => {
    createClient.mockReset().mockReturnValue(answer('app'));
    createSupabaseServerClient.mockReset().mockResolvedValue(answer('site'));
});

test('a JWT goes as the app session, anything else as the site cookie', async () => {
    expect(await ask('Bearer headers.payloads.signature_s-1')).toEqual({ id: 'app' });
    expect(createClient.mock.calls[0][2].global.headers.Authorization).toBe('Bearer headers.payloads.signature_s-1');
    createClient.mockClear();
    for (const value of [undefined, 'Bearer onlyonepart', 'Bearer a.b', 'Bearer a.b.c d', 'Bearer aXbXc']) expect(await ask(value)).toEqual({ id: 'site' });
    expect(createClient).not.toHaveBeenCalled();
});
