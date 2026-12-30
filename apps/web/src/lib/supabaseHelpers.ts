// apps/web/src/lib/supabaseHelpers.ts

/**
 * Утилиты для создания Supabase клиентов
 * Устраняет дублирование кода создания клиентов в API routes
 */

import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { cache } from 'react';

import { readBearerToken } from './callerAhead';
import { 
    getSupabaseUrl, 
    getSupabaseAnonKey, 
} from './env';
import { getServiceClient } from './supabaseService';

import type { Database } from '@/types/supabase';

/**
 * Создает Supabase клиент для серверных компонентов (с cookies)
 * Используется для операций с RLS политиками
 *
 * One client for all the parts of a page: a page that begins from memory is not held up for a session that has run out (middleware.ts), so its own
 * questions renew it, and once is enough for all of them. In a route handler each call makes a client of its own, as React's cache works only in a page.
 */
export const createSupabaseServerClient = cache(async () => {
    // The mobile app calls the same routes with `Authorization: Bearer <access token>` instead of
    // the web session cookie: the caller is then that token, everywhere this client is used.
    const bearer = await readBearerToken();
    if (bearer) return createBearerServerClient(bearer);

    const cookieStore = await cookies();
    const url = getSupabaseUrl();
    const anon = getSupabaseAnonKey();

    return createServerClient<Database>(url, anon, {
        cookies: {
            get: (n: string) => cookieStore.get(n)?.value,
            set: () => {},
            remove: () => {},
        },
    });
});

/**
 * An RLS client acting as the Bearer token's user. A header-only client keeps no session, so
 * `auth.getUser()` without an argument would answer "no session": it is bound to the token here,
 * which makes the existing `getUser()` calls of every route validate the mobile token. The type is
 * the cookie client's, so callers do not change.
 */
function createBearerServerClient(token: string): ReturnType<typeof createServerClient<Database>> {
    const client = createClient<Database>(getSupabaseUrl(), getSupabaseAnonKey(), {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const getUser = client.auth.getUser.bind(client.auth);
    client.auth.getUser = (jwt?: string) => getUser(jwt ?? token);
    return client as unknown as ReturnType<typeof createServerClient<Database>>;
}

/** Service-role client (bypasses RLS); the same client as getServiceClient. */
export function createSupabaseAdminClient() {
    return getServiceClient();
}

/**
 * Создает публичный/анонимный Supabase клиент без cookies и без session persistence.
 * Используется для public API routes, где авторизация пользователя не требуется.
 */
export function createSupabaseAnonClient() {
    const url = getSupabaseUrl();
    const anon = getSupabaseAnonKey();

    return createClient<Database>(url, anon, {
        auth: {
            persistSession: false,
            autoRefreshToken: false,
        },
    });
}

/**
 * Создает оба клиента (server и admin) одновременно
 * Удобно когда нужны оба клиента
 */
export async function createSupabaseClients() {
    return {
        supabase: await createSupabaseServerClient(),
        admin: createSupabaseAdminClient(),
    };
}

