import type { NextResponse } from 'next/server';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { isAuthorizedCronRequest } from '@/lib/cronAuthorization';
import { getServiceClient } from '@/lib/supabaseService';

/** As many connections as the API server of Supabase has; a page asks up to that many questions at once. */
const CONNECTIONS = 10;
/** Shorter than the 20 seconds between two calls: a slow answer does not live beside the next call. */
const TIMEOUT_MS = 10_000;
/** An id no account has: the sign-in service looks for it in the database and finds nobody. */
const NOBODY = '00000000-0000-4000-8000-000000000000';

/**
 * Keeps the connections of Supabase to the database ready (docs/BUGS.md B-105, CRON_SETUP.md). The API server does not use a connection again
 * after 30 idle seconds, and a new one reads the descriptions and the access rules of the tables anew; the sign-in service closes its own
 * after a minute. The first page after a silence waited for all of that. Ten questions at once use every connection before it expires.
 *
 * Nothing is read or changed, so there is no row in cron_executions. A question that failed is only counted: the next page is slower, and an
 * outage would otherwise report itself three times a minute.
 */
export async function runApiConnectionsCronHttp(req: Request, cronSecret: string | undefined): Promise<NextResponse> {
    if (!isAuthorizedCronRequest(req, cronSecret)) {
        return createErrorResponse('auth', serverCommonRu['server.common.notAuthorized'], undefined, 401);
    }
    const supabase = getServiceClient({ timeoutMs: TIMEOUT_MS });
    const [account, answers] = await Promise.all([
        supabase.auth.admin.getUserById(NOBODY),
        Promise.all(Array.from({ length: CONNECTIONS }, () => supabase.rpc('api_connection_ready'))),
    ]);
    const kept = answers.filter(({ data }) => data === 'kept').length;
    const opened = answers.filter(({ data }) => data === 'ready').length;
    return createSuccessResponse({ kept, opened, failed: CONNECTIONS - kept - opened, signIn: account.error?.status === 404 });
}
