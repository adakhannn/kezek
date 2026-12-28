import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { NextResponse } from 'next/server';

import { serverAuthRu } from '@/app/_components/i18n/dictionaries/serverAuth.ru';
import { createErrorResponse } from '@/lib/apiErrorHandler';
import { getUserAndReadAhead } from '@/lib/callerAhead';
import { getSupabaseAnonKey, getSupabaseUrl } from '@/lib/env';
import { logDebug, logError } from '@/lib/log';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import type { DbClient } from '@/lib/supabaseTypes';
import type { Database } from '@/types/supabase';

export type RequestAuthContext<T = never> = {
    supabase: SupabaseClient;
    user: User;
    authSource: 'bearer' | 'cookie';
    /** What `readAhead` has read for this user; null or absent: read it the ordinary way. */
    ahead?: T | null;
};

/** The session has ended: the words the person reads, in their language (serverMessages.ts). */
const signInAgain = () => createErrorResponse('auth', serverAuthRu['server.auth.signInAgain'], undefined, 401);

/**
 * The signed-in caller of a request (cookie session or mobile Bearer), or the 401 answer. `readAhead` reads what the request needs first while the
 * token is being checked (callerAhead.ts): with the caller's own client, and only reads.
 */
export async function resolveRequestAuthContext<T = never>(
    req: Request,
    scope: string,
    readAhead?: (supabase: SupabaseClient, userId: string) => Promise<T>,
): Promise<RequestAuthContext<T> | NextResponse> {
    const checkUser = async (supabase: SupabaseClient) => readAhead
        ? getUserAndReadAhead(supabase, (userId) => readAhead(supabase, userId))
        : { ...await supabase.auth.getUser(), ahead: undefined };
    const authHeader = req.headers.get('Authorization');
    const bearerToken = authHeader?.startsWith('Bearer ')
        ? authHeader.substring(7)
        : null;

    if (bearerToken) {
        const supabase = createClient(getSupabaseUrl(), getSupabaseAnonKey(), {
            global: {
                headers: {
                    Authorization: `Bearer ${bearerToken}`,
                },
            },
            auth: {
                persistSession: false,
                autoRefreshToken: false,
            },
        });

        const {
            data: { user },
            error,
            ahead,
        } = await checkUser(supabase);

        if (error || !user) {
            logError(scope, 'Bearer token auth failed', {
                error: error?.message || 'No user',
                hasToken: !!bearerToken,
                tokenLength: bearerToken.length,
            });
            return signInAgain();
        }

        logDebug(scope, 'Bearer token auth successful', { userId: user.id });
        return { supabase, user, authSource: 'bearer', ahead };
    }

    const supabase = await createSupabaseServerClient();
    const {
        data: { user },
        error,
        ahead,
    } = await checkUser(supabase);

    if (error || !user) return signInAgain();

    return { supabase, user, authSource: 'cookie', ahead };
}

/**
 * The signed-in caller of a public endpoint, or null (anonymous; never a 401). A mobile Bearer
 * token and the web session cookie both identify the caller (API-09, CI-09: mobile beacons were
 * stored as anonymous because only cookies were read).
 */
export async function resolveOptionalRequestUser(req: Request): Promise<User | null> {
    try {
        const header = req.headers.get('Authorization') ?? '';
        if (/^Bearer [^.\s]+\.[^.\s]+\.[^.\s]+$/.test(header)) {
            const supabase = createClient(getSupabaseUrl(), getSupabaseAnonKey(), {
                global: { headers: { Authorization: header } },
                auth: { persistSession: false, autoRefreshToken: false },
            });
            const { data, error } = await supabase.auth.getUser();
            return error ? null : data.user ?? null;
        }
        const supabase = await createSupabaseServerClient();
        const { data, error } = await supabase.auth.getUser();
        return error ? null : data.user ?? null;
    } catch {
        return null;
    }
}

/**
 * The Supabase client acting as the caller, without deciding the 401 (services that check the user
 * themselves answer it). A mobile Bearer token is used when present, the web session cookie
 * otherwise, so the same route serves the website and the app (C9, C10, C13, B5).
 */
export async function createRequestSupabaseClient(req: Request): Promise<DbClient> {
    const header = req.headers.get('Authorization') ?? '';
    if (header.startsWith('Bearer ') && header.length > 'Bearer '.length) {
        return createClient<Database>(getSupabaseUrl(), getSupabaseAnonKey(), {
            global: { headers: { Authorization: header } },
            auth: { persistSession: false, autoRefreshToken: false },
        });
    }
    return createSupabaseServerClient();
}

/** The request carries a non-empty `Authorization: Bearer` token (the mobile app). */
export function hasBearerAuthorization(req: Request): boolean {
    const header = req.headers.get('Authorization') ?? '';
    return header.startsWith('Bearer ') && header.length > 'Bearer '.length;
}
