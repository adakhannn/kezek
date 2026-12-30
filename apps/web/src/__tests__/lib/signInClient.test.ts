/** The session that a route opens for a browser: in the cookies of the answer that is given it, and nowhere else (W-008). */
import { createServerClient } from '@supabase/ssr';
import { NextResponse } from 'next/server';

import { createSignInClient } from '@/lib/signInClient';

jest.mock('@supabase/ssr', () => ({ createServerClient: jest.fn() }));
jest.mock('@/lib/env', () => ({ getSupabaseUrl: () => 'https://example.supabase.co', getSupabaseAnonKey: () => 'anon' }));
jest.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [{ name: 'sb-old.1', value: 'x' }] }) }));

type Cookies = { getAll(): unknown; setAll(cookies: object[], headers?: Record<string, string>): void };

test('the cookies wait for the answer they belong to', async () => {
    jest.mocked(createServerClient).mockReturnValue('supabase' as never);
    const { supabase, keepSession } = await createSignInClient();
    expect(supabase).toBe('supabase');
    const { cookies } = jest.mocked(createServerClient).mock.calls[0][2] as unknown as { cookies: Cookies };
    expect(cookies.getAll()).toEqual([{ name: 'sb-old.1', value: 'x' }]);

    cookies.setAll([{ name: 'sb-new', value: 's1', options: { path: '/', maxAge: 100 } }], { 'Cache-Control': 'private, no-store' });
    cookies.setAll([{ name: 'sb-old.1', value: '', options: { path: '/', maxAge: 0 } }]);

    // A refusal made by the same route: whatever was opened before it does not go with it.
    expect(NextResponse.redirect('https://kelchi.kg/auth/sign-in').headers.getSetCookie()).toEqual([]);

    const answer = keepSession(NextResponse.redirect('https://kelchi.kg/staff'));
    expect(answer.headers.getSetCookie()).toEqual([expect.stringMatching(/^sb-new=s1;.*Max-Age=100/), expect.stringMatching(/^sb-old\.1=;.*Max-Age=0/)]);
    expect(answer.headers.get('cache-control')).toBe('private, no-store');
    expect(answer.headers.get('location')).toBe('https://kelchi.kg/staff');
});
