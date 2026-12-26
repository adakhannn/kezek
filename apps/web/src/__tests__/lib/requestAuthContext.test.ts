import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { localizeApiResponse } from '@/lib/serverMessages';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';

jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock('@/lib/env', () => ({ getSupabaseUrl: () => 'https://db.test', getSupabaseAnonKey: () => 'anon' }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logDebug: jest.fn() }));

const session = (user: { id: string } | null) => ({ auth: { getUser: jest.fn().mockResolvedValue({ data: { user }, error: user ? null : { message: 'session expired' } }) } });
const request = (headers: Record<string, string> = {}) => new Request('http://localhost/api/any', { headers });

describe('resolveRequestAuthContext', () => {
    // The pages show the message of the answer as it is: an English «Not signed in» stood in a Russian window.
    test.each([
        ['the cookie of the site', {}],
        ['the token of the app', { Authorization: 'Bearer ended' }],
    ])('an ended session is said in the language of the person: %s', async (_name, headers) => {
        jest.mocked(createSupabaseServerClient).mockResolvedValue(session(null) as never);
        jest.mocked(createClient).mockReturnValue(session(null) as never);

        for (const [locale, message] of [['ru', 'Войдите в Kelchi заново'], ['ky', 'Kelchi\'ге кайра кириңиз'], ['en', 'Sign in to Kelchi again']] as const) {
            const response = await resolveRequestAuthContext(request(headers as Record<string, string>), 'Test');
            expect(response).toBeInstanceOf(NextResponse);
            const answer = await localizeApiResponse(response as NextResponse, locale);
            expect(answer.status).toBe(401);
            expect(await answer.json()).toMatchObject({ ok: false, error: 'auth', message });
        }
    });

    test('a live session passes, with its source', async () => {
        jest.mocked(createSupabaseServerClient).mockResolvedValue(session({ id: 'person' }) as never);
        jest.mocked(createClient).mockReturnValue(session({ id: 'person' }) as never);
        expect(await resolveRequestAuthContext(request(), 'Test')).toMatchObject({ user: { id: 'person' }, authSource: 'cookie' });
        expect(await resolveRequestAuthContext(request({ Authorization: 'Bearer live' }), 'Test')).toMatchObject({ user: { id: 'person' }, authSource: 'bearer' });
    });
});
