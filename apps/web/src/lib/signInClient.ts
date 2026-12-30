import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { cookies } from 'next/headers';
import type { NextResponse } from 'next/server';

import { getSupabaseAnonKey, getSupabaseUrl } from '@/lib/env';
import type { Database } from '@/types/supabase';

export type SignInClient = {
    supabase: ReturnType<typeof createServerClient<Database>>;
    /** Gives the opened session to the browser with this answer. Without it a session that was opened by mistake goes nowhere. */
    keepSession(response: NextResponse): NextResponse;
};

/**
 * Supabase for a route that signs a browser in: the session goes into the cookies of the answer, where the site keeps it, and the very next page knows the
 * person. No token stands in an address, and no page has to load only to take the session over (W-008).
 */
export async function createSignInClient(): Promise<SignInClient> {
    const store = await cookies();
    const session: { name: string; value: string; options: CookieOptions }[] = [];
    const headers: Record<string, string> = {};
    const supabase = createServerClient<Database>(getSupabaseUrl(), getSupabaseAnonKey(), {
        cookies: {
            getAll: () => store.getAll(),
            setAll(changed: typeof session, noStore: Record<string, string> = {}) {
                session.push(...changed);
                Object.assign(headers, noStore);
            },
        },
    });
    return {
        supabase,
        keepSession(response) {
            for (const { name, value, options } of session) response.cookies.set(name, value, options);
            for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
            return response;
        },
    };
}
