import { NextResponse } from 'next/server';
import { z } from 'zod';

import { readClientCard, readClientsPage, readViewerRole, recordClientCardOpened, type ClientCardRpc } from './clientCardService';
import { CLIENT_CARD_HISTORY_PAGE, CLIENTS_PAGE_SIZE, CLIENT_SORTS, isClientKey, type ClientSort } from './clientCardTypes';

import { serverClientsRu } from '@/app/_components/i18n/dictionaries/serverClients.ru';
import { createErrorResponse } from '@/lib/apiErrorHandler';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { requestLocale } from '@/lib/serverMessages';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * HTTP boundary of the client card, step 1 (docs/api/BUSINESS_WORKFLOWS.md «Клиенты бизнеса»): POST with a JSON
 * body, so a guest's phone (inside the key) never appears in a URL or an access log. The caller is the website
 * session cookie or the app's Bearer token; the RPC checks the role in the business. Answers are flat
 * `{ ok: true, ... }` (the contract the app builds against) and never cached.
 */

const m = serverClientsRu;
export const CLIENT_CARD_CACHE_CONTROL = 'private, no-store';

const listSchema = z.object({
    bizId: z.string().uuid(),
    search: z.string().max(100).optional().nullable(),
    sort: z.enum(CLIENT_SORTS as [ClientSort, ...ClientSort[]]).optional(),
    limit: z.number().int().min(1).max(100).optional(),
    offset: z.number().int().min(0).max(100000).optional(),
}).strict();

const cardSchema = z.object({
    bizId: z.string().uuid(),
    key: z.string().max(64).refine(isClientKey),
    historyLimit: z.number().int().min(1).max(100).optional(),
    historyOffset: z.number().int().min(0).max(100000).optional(),
}).strict();

function noStore<R extends Response>(response: R): R {
    response.headers.set('Cache-Control', CLIENT_CARD_CACHE_CONTROL);
    return response;
}

const invalid = () => noStore(createErrorResponse('validation', m['server.clients.invalid'], undefined, 400));

async function readBody(req: Request): Promise<unknown> {
    try {
        return await req.json();
    } catch {
        return undefined;
    }
}

async function session(req: Request, scope: string): Promise<{ db: ClientCardRpc; userId: string; source: 'web' | 'mobile' } | NextResponse> {
    const ctx = await resolveRequestAuthContext(req, scope);
    if (ctx instanceof NextResponse) return noStore(createErrorResponse('auth', m['server.clients.unauthorized'], undefined, 401));
    return { db: ctx.supabase as unknown as ClientCardRpc, userId: ctx.user.id, source: ctx.authSource === 'bearer' ? 'mobile' : 'web' };
}

/** POST /api/dashboard/clients { bizId, search?, sort?, limit?, offset? } → { ok, total, items } */
export async function runBusinessClientsHttp(req: Request): Promise<NextResponse> {
    const parsed = listSchema.safeParse(await readBody(req));
    if (!parsed.success) return invalid();
    const auth = await session(req, 'BusinessClientsPage');
    if (auth instanceof NextResponse) return auth;
    const body = parsed.data;
    const result = await readClientsPage(auth.db, {
        bizId: body.bizId,
        search: body.search?.trim() ? body.search.trim() : null,
        sort: body.sort ?? 'lastVisit',
        limit: body.limit ?? CLIENTS_PAGE_SIZE,
        offset: body.offset ?? 0,
    });
    if (!result.ok) return noStore(createErrorResponse(result.error, result.message, undefined, result.status));
    return noStore(NextResponse.json({ ok: true, total: result.data.total, items: result.data.items }));
}

/**
 * POST /api/dashboard/clients/card { bizId, key, historyLimit?, historyOffset? } → { ok, timezone, client, summary,
 * upcoming, history, historyTotal, packages }. Service names are in the request language (X-Kezek-Locale of the
 * app, else the site's kezek_lang cookie). Opening a card (its first history page) records client_card_opened on
 * the server with the business and the opener's role; «Показать ещё» pages record nothing.
 */
export async function runBusinessClientCardHttp(req: Request): Promise<NextResponse> {
    const parsed = cardSchema.safeParse(await readBody(req));
    if (!parsed.success) return invalid();
    const auth = await session(req, 'BusinessClientCard');
    if (auth instanceof NextResponse) return auth;
    const body = parsed.data;
    const result = await readClientCard(auth.db, {
        bizId: body.bizId,
        key: body.key,
        historyLimit: body.historyLimit ?? CLIENT_CARD_HISTORY_PAGE,
        historyOffset: body.historyOffset ?? 0,
        locale: await requestLocale(),
    });
    if (!result.ok) return noStore(createErrorResponse(result.error, result.message, undefined, result.status));
    if ((body.historyOffset ?? 0) === 0) {
        const admin = getServiceClient();
        const role = await readViewerRole(admin, auth.userId, body.bizId);
        if (role) await recordClientCardOpened(admin as unknown as Parameters<typeof recordClientCardOpened>[0], { bizId: body.bizId, role, source: auth.source });
    }
    return noStore(NextResponse.json({ ok: true, ...result.data }));
}
