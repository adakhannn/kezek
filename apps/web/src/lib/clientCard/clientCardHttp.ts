import { NextResponse } from 'next/server';
import { z } from 'zod';

import { readClientCard, readClientsPage, readPackageSale, readViewerRole, recordClientCardOpened, type ClientCardRpc, type ClientCardViewerRole } from './clientCardService';
import {
    CLIENT_AUDIT_PAGE,
    CLIENT_CARD_HISTORY_PAGE,
    CLIENT_IMPORT_MAX_ROWS,
    CLIENT_IMPORT_NAME_MAX,
    CLIENT_NOTE_MAX_LENGTH,
    CLIENT_PINNED_MAX_BOOKINGS,
    CLIENTS_PAGE_SIZE,
    CLIENT_SORTS,
    isClientKey,
    type ClientCardPackageSale,
    type ClientSort,
} from './clientCardTypes';
import { deleteGuestData, importBusinessClients, lookupBusinessClients, mergeClientCards, unmergeClientCard, type ClientLookupAdmin, type ClientMergeFailure } from './clientMergeService';
import { createClientNote, deleteClientNote, readClientAudit, readPinnedNotes, updateClientNote, type ClientNoteFailure } from './clientNotesService';

import { serverClientsRu } from '@/app/_components/i18n/dictionaries/serverClients.ru';
import { createErrorResponse } from '@/lib/apiErrorHandler';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { requestLocale } from '@/lib/serverMessages';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * HTTP boundary of the client card, steps 1-3 (docs/api/BUSINESS_WORKFLOWS.md «Клиенты бизнеса»): POST with a JSON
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
 * upcoming, history, historyTotal, packages, packageSale }. Service names are in the request language (X-Kezek-Locale of the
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
    let packageSale: ClientCardPackageSale | null = null;
    if ((body.historyOffset ?? 0) === 0) {
        const admin = getServiceClient();
        // a master's card (step 2) says so itself; a manager's role is read for the event
        const isStaff = result.data.viewer?.role === 'staff';
        const [role, sale] = await Promise.all([
            isStaff ? ('staff' as ClientCardViewerRole) : readViewerRole(admin, auth.userId, body.bizId),
            isStaff ? null : readPackageSale(admin, body.bizId, result.data.client.kind),
        ]);
        packageSale = sale;
        if (role) await recordClientCardOpened(admin as unknown as Parameters<typeof recordClientCardOpened>[0], { bizId: body.bizId, role, source: auth.source });
    }
    return noStore(NextResponse.json({ ok: true, ...result.data, packageSale }));
}

// ---------------------------------------------------------------------------------------------------------------
// Step 2: notes, pins and the journal. A refusal carries the SQL code twice, as the top-level `code` (what the app
// reads) and as `details.code` (CLIENT_NOTE_CONFLICT with 409, CLIENT_NOTE_BAD_BOOKING, ...): the app and the site
// tell the cases apart by it. Note texts are never logged.
// ---------------------------------------------------------------------------------------------------------------

/** An ISO timestamp exactly as the card sent it (microseconds and offset kept). */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)$/;

const noteText = z.string().max(CLIENT_NOTE_MAX_LENGTH * 4);

const createSchema = z.object({
    bizId: z.string().uuid(),
    key: z.string().max(64).refine(isClientKey),
    body: noteText,
    pinned: z.boolean().optional(),
    bookingId: z.string().uuid().nullable().optional(),
}).strict();

const updateSchema = z.object({
    bizId: z.string().uuid(),
    noteId: z.string().uuid(),
    body: noteText,
    pinned: z.boolean(),
    expectedUpdatedAt: z.string().max(40).regex(TIMESTAMP),
}).strict();

const deleteSchema = z.object({ bizId: z.string().uuid(), noteId: z.string().uuid() }).strict();

const pinnedSchema = z.object({
    bizId: z.string().uuid(),
    bookingIds: z.array(z.string().uuid()).min(1).max(CLIENT_PINNED_MAX_BOOKINGS),
}).strict();

const auditSchema = z.object({
    bizId: z.string().uuid(),
    key: z.string().max(64).refine(isClientKey),
    limit: z.number().int().min(1).max(100).optional(),
    offset: z.number().int().min(0).max(100000).optional(),
}).strict();

/** A 4xx refusal with its CLIENT_* code; the localizer keeps the extra `code` field. */
const refusal = (error: ClientNoteFailure['error'], message: string, code: string, status: number) =>
    noStore(NextResponse.json({ ok: false, error, message, code, details: { code } }, { status }));

const noteFailed = (failure: ClientNoteFailure) => (failure.code
    ? refusal(failure.error, failure.message, failure.code, failure.status)
    : noStore(createErrorResponse(failure.error, failure.message, undefined, failure.status)));

const badBody = () => refusal('validation', m['server.clients.noteInvalid'], 'CLIENT_NOTE_BAD_BODY', 400);

/** Trimmed text of 1..1000 characters, else null. */
function validNoteBody(raw: string): string | null {
    const body = raw.trim();
    return body.length >= 1 && body.length <= CLIENT_NOTE_MAX_LENGTH ? body : null;
}

/** POST /api/dashboard/clients/notes/create { bizId, key, body, pinned?, bookingId? } → { ok, note } */
export async function runClientNoteCreateHttp(req: Request): Promise<NextResponse> {
    const parsed = createSchema.safeParse(await readBody(req));
    if (!parsed.success) return invalid();
    const body = validNoteBody(parsed.data.body);
    if (!body) return badBody();
    const auth = await session(req, 'BusinessClientNoteCreate');
    if (auth instanceof NextResponse) return auth;
    const result = await createClientNote(auth.db, {
        bizId: parsed.data.bizId,
        key: parsed.data.key,
        body,
        pinned: parsed.data.pinned ?? false,
        bookingId: parsed.data.bookingId ?? null,
    });
    if (!result.ok) return noteFailed(result);
    return noStore(NextResponse.json({ ok: true, note: result.data }));
}

/** POST /api/dashboard/clients/notes/update { bizId, noteId, body, pinned, expectedUpdatedAt } → { ok, note }; 409 on a stale version. */
export async function runClientNoteUpdateHttp(req: Request): Promise<NextResponse> {
    const parsed = updateSchema.safeParse(await readBody(req));
    if (!parsed.success) return invalid();
    const body = validNoteBody(parsed.data.body);
    if (!body) return badBody();
    const auth = await session(req, 'BusinessClientNoteUpdate');
    if (auth instanceof NextResponse) return auth;
    const result = await updateClientNote(auth.db, { ...parsed.data, body });
    if (!result.ok) return noteFailed(result);
    return noStore(NextResponse.json({ ok: true, note: result.data }));
}

/** POST /api/dashboard/clients/notes/delete { bizId, noteId } → { ok: true } */
export async function runClientNoteDeleteHttp(req: Request): Promise<NextResponse> {
    const parsed = deleteSchema.safeParse(await readBody(req));
    if (!parsed.success) return invalid();
    const auth = await session(req, 'BusinessClientNoteDelete');
    if (auth instanceof NextResponse) return auth;
    const result = await deleteClientNote(auth.db, parsed.data);
    if (!result.ok) return noteFailed(result);
    return noStore(NextResponse.json({ ok: true }));
}

/** POST /api/dashboard/clients/pinned { bizId, bookingIds: uuid[1..200] } → { ok, items: { bookingId, notes: { id, body }[] }[] } */
export async function runClientPinnedHttp(req: Request): Promise<NextResponse> {
    const parsed = pinnedSchema.safeParse(await readBody(req));
    if (!parsed.success) return refusal('validation', m['server.clients.pinnedInvalid'], 'CLIENT_CARD_BAD_BOOKINGS', 400);
    const auth = await session(req, 'BusinessClientPinned');
    if (auth instanceof NextResponse) return auth;
    const bookingIds = [...new Set(parsed.data.bookingIds.map((id) => id.toLowerCase()))];
    const result = await readPinnedNotes(auth.db, { bizId: parsed.data.bizId, bookingIds });
    if (!result.ok) return noteFailed(result);
    return noStore(NextResponse.json({ ok: true, items: result.data }));
}

/** POST /api/dashboard/clients/audit { bizId, key, limit?, offset? } → { ok, total, items } (owner). */
export async function runClientAuditHttp(req: Request): Promise<NextResponse> {
    const parsed = auditSchema.safeParse(await readBody(req));
    if (!parsed.success) return invalid();
    const auth = await session(req, 'BusinessClientAudit');
    if (auth instanceof NextResponse) return auth;
    const result = await readClientAudit(auth.db, {
        bizId: parsed.data.bizId,
        key: parsed.data.key,
        limit: parsed.data.limit ?? CLIENT_AUDIT_PAGE,
        offset: parsed.data.offset ?? 0,
    });
    if (!result.ok) return noteFailed(result);
    return noStore(NextResponse.json({ ok: true, total: result.data.total, items: result.data.items }));
}

// ---------------------------------------------------------------------------------------------------------------
// Step 3: merge, unmerge, a guest's data deletion and «Из базы». Refusals carry the SQL code as `code` and
// `details.code`; a merge refusal adds `details.reason` (same_card | account_pair | source_merged |
// source_has_children | target_merged | not_found). Keys and phones are never logged.
// ---------------------------------------------------------------------------------------------------------------

const mergeSchema = z.object({
    bizId: z.string().uuid(),
    sourceKey: z.string().max(64).refine(isClientKey),
    targetKey: z.string().max(64).refine(isClientKey),
}).strict();

const unmergeSchema = z.object({ bizId: z.string().uuid(), key: z.string().max(64).refine(isClientKey) }).strict();

const deleteGuestSchema = z.object({
    bizId: z.string().uuid(),
    key: z.string().max(64).refine(isClientKey),
    confirmLast4: z.string().max(8),
}).strict();

const lookupSchema = z.object({ bizId: z.string().uuid(), q: z.string().max(100) }).strict();

const mergeFailed = (failure: ClientMergeFailure) => {
    if (!failure.code) return noStore(createErrorResponse(failure.error, failure.message, undefined, failure.status));
    const details: Record<string, string> = { code: failure.code };
    if (failure.reason) details.reason = failure.reason;
    return noStore(NextResponse.json({ ok: false, error: failure.error, message: failure.message, code: failure.code, details }, { status: failure.status }));
};

/** POST /api/dashboard/clients/merge { bizId, sourceKey, targetKey } → { ok, rootKey } (owner). */
export async function runClientMergeHttp(req: Request): Promise<NextResponse> {
    const parsed = mergeSchema.safeParse(await readBody(req));
    if (!parsed.success) return invalid();
    const auth = await session(req, 'BusinessClientMerge');
    if (auth instanceof NextResponse) return auth;
    const result = await mergeClientCards(auth.db, parsed.data);
    if (!result.ok) return mergeFailed(result);
    return noStore(NextResponse.json({ ok: true, rootKey: result.data.rootKey }));
}

/** POST /api/dashboard/clients/unmerge { bizId, key } → { ok, rootKey } (owner; key: the merged guest card). */
export async function runClientUnmergeHttp(req: Request): Promise<NextResponse> {
    const parsed = unmergeSchema.safeParse(await readBody(req));
    if (!parsed.success) return invalid();
    const auth = await session(req, 'BusinessClientUnmerge');
    if (auth instanceof NextResponse) return auth;
    const result = await unmergeClientCard(auth.db, parsed.data);
    if (!result.ok) return mergeFailed(result);
    return noStore(NextResponse.json({ ok: true, rootKey: result.data.rootKey }));
}

/** POST /api/dashboard/clients/delete-guest-data { bizId, key, confirmLast4 } → { ok, bookings, reviews, queue, notes }. */
export async function runClientDeleteGuestDataHttp(req: Request): Promise<NextResponse> {
    const parsed = deleteGuestSchema.safeParse(await readBody(req));
    if (!parsed.success) return invalid();
    const confirmLast4 = parsed.data.confirmLast4.trim();
    if (!/^[0-9]{4}$/.test(confirmLast4)) {
        return mergeFailed({ ok: false, status: 400, error: 'validation', message: m['server.clients.deleteConfirmMismatch'], code: 'CLIENT_DELETE_CONFIRM_MISMATCH' });
    }
    const auth = await session(req, 'BusinessClientDeleteGuestData');
    if (auth instanceof NextResponse) return auth;
    const result = await deleteGuestData(auth.db, { bizId: parsed.data.bizId, key: parsed.data.key, confirmLast4 });
    if (!result.ok) return mergeFailed(result);
    return noStore(NextResponse.json({ ok: true, ...result.data }));
}

/** POST /api/dashboard/clients/lookup { bizId, q } → { ok, items } (owner): «Из базы» at the reception. */
export async function runClientLookupHttp(req: Request): Promise<NextResponse> {
    const parsed = lookupSchema.safeParse(await readBody(req));
    if (!parsed.success) return invalid();
    const auth = await session(req, 'BusinessClientLookup');
    if (auth instanceof NextResponse) return auth;
    const result = await lookupBusinessClients(auth.db, getServiceClient() as unknown as ClientLookupAdmin, parsed.data);
    if (!result.ok) return mergeFailed(result);
    return noStore(NextResponse.json({ ok: true, items: result.data }));
}

const importSchema = z.object({
    bizId: z.string().uuid(),
    rows: z.array(z.object({ name: z.string().max(CLIENT_IMPORT_NAME_MAX), phone: z.string().min(1).max(60) }).strict()).min(1).max(CLIENT_IMPORT_MAX_ROWS),
    apply: z.boolean(),
}).strict();

/**
 * POST /api/dashboard/clients/import { bizId, rows: [{ name, phone }], apply } → { ok, total, added, existing, duplicates,
 * invalid, team } (owner). `apply: false` counts without writing. Names and phones are never logged.
 */
export async function runClientsImportHttp(req: Request): Promise<NextResponse> {
    const parsed = importSchema.safeParse(await readBody(req));
    if (!parsed.success) {
        return mergeFailed({ ok: false, status: 400, error: 'validation', message: m['server.clients.importInvalid'], code: 'CLIENT_IMPORT_BAD_ROWS' });
    }
    const auth = await session(req, 'BusinessClientsImport');
    if (auth instanceof NextResponse) return auth;
    const result = await importBusinessClients(auth.db, parsed.data);
    if (!result.ok) return mergeFailed(result);
    return noStore(NextResponse.json({ ok: true, ...result.data }));
}
