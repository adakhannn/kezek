import type { ClientCardRpc } from './clientCardService';
import type { ClientAuditPage, ClientNote, ClientPinnedItem } from './clientCardTypes';

import { serverClientsRu } from '@/app/_components/i18n/dictionaries/serverClients.ru';
import { reportDatabaseError } from '@/lib/apiErrorHandler';

/**
 * Client card, step 2: notes, the «Важно» pins of a page of bookings and the journal
 * (20261228100000_business_client_notes.sql). The RPCs run with the caller's own session, so the database decides who
 * may do what (managers any note, masters only their own clients and notes). A refusal keeps its SQL code
 * (CLIENT_NOTE_CONFLICT, ...) for the screens in `details.code`; anything unexpected is a 500 without database text.
 * Note texts, keys and phones are never logged: only the SQL error code reaches Sentry.
 */

const m = serverClientsRu;

type RpcError = { code?: string | null; message?: string | null } | null;

export type ClientNoteErrorCode =
    | 'CLIENT_CARD_FORBIDDEN'
    | 'CLIENT_CARD_NOT_FOUND'
    | 'CLIENT_CARD_BAD_KEY'
    | 'CLIENT_CARD_BAD_BOOKINGS'
    | 'CLIENT_NOTE_FORBIDDEN'
    | 'CLIENT_NOTE_NOT_FOUND'
    | 'CLIENT_NOTE_BAD_BODY'
    | 'CLIENT_NOTE_BAD_BOOKING'
    | 'CLIENT_NOTE_CONFLICT';

export type ClientNoteFailure = {
    ok: false;
    status: 400 | 403 | 404 | 409 | 500;
    error: 'validation' | 'forbidden' | 'not_found' | 'conflict' | 'internal';
    message: string;
    code: ClientNoteErrorCode | null;
};
export type ClientNoteResult<T> = { ok: true; data: T } | ClientNoteFailure;

// Ordered: the first code found in the database message wins.
const KNOWN: { code: ClientNoteErrorCode; status: ClientNoteFailure['status']; error: ClientNoteFailure['error']; message: string }[] = [
    { code: 'CLIENT_NOTE_CONFLICT', status: 409, error: 'conflict', message: m['server.clients.noteConflict'] },
    { code: 'CLIENT_NOTE_FORBIDDEN', status: 403, error: 'forbidden', message: m['server.clients.noteForbidden'] },
    { code: 'CLIENT_NOTE_NOT_FOUND', status: 404, error: 'not_found', message: m['server.clients.noteNotFound'] },
    { code: 'CLIENT_NOTE_BAD_BODY', status: 400, error: 'validation', message: m['server.clients.noteInvalid'] },
    { code: 'CLIENT_NOTE_BAD_BOOKING', status: 400, error: 'validation', message: m['server.clients.noteBadBooking'] },
    { code: 'CLIENT_CARD_BAD_BOOKINGS', status: 400, error: 'validation', message: m['server.clients.pinnedInvalid'] },
    { code: 'CLIENT_CARD_FORBIDDEN', status: 403, error: 'forbidden', message: m['server.clients.forbidden'] },
    { code: 'CLIENT_CARD_NOT_FOUND', status: 404, error: 'not_found', message: m['server.clients.notFound'] },
    { code: 'CLIENT_CARD_BAD_KEY', status: 400, error: 'validation', message: m['server.clients.invalid'] },
];

export function noteFailure(scope: string, error: RpcError, fallback: string = m['server.clients.noteFailed']): ClientNoteFailure {
    const text = `${error?.message ?? ''}`;
    const known = KNOWN.find((entry) => text.includes(entry.code));
    if (known) return { ok: false, status: known.status, error: known.error, message: known.message, code: known.code };
    if (error?.code === '42501') {
        return { ok: false, status: 403, error: 'forbidden', message: m['server.clients.forbidden'], code: 'CLIENT_CARD_FORBIDDEN' };
    }
    // Only the SQL state: a constraint message could quote the row, and the row holds the note text.
    reportDatabaseError(scope, { code: error?.code ?? 'unknown', message: 'client note rpc failed' }, fallback);
    return { ok: false, status: 500, error: 'internal', message: fallback, code: null };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function noteAnswer(scope: string, data: unknown): ClientNoteResult<ClientNote> {
    if (!isRecord(data) || !isRecord(data.note) || typeof data.note.id !== 'string') {
        return noteFailure(scope, { message: 'unexpected answer' });
    }
    return { ok: true, data: data.note as unknown as ClientNote };
}

export async function createClientNote(
    db: ClientCardRpc,
    args: { bizId: string; key: string; body: string; pinned: boolean; bookingId: string | null },
): Promise<ClientNoteResult<ClientNote>> {
    const { data, error } = await db.rpc('business_client_note_create', {
        p_biz_id: args.bizId,
        p_key: args.key,
        p_body: args.body,
        p_pinned: args.pinned,
        p_booking_id: args.bookingId,
    });
    if (error) return noteFailure('BusinessClientNoteCreate', error);
    return noteAnswer('BusinessClientNoteCreate', data);
}

export async function updateClientNote(
    db: ClientCardRpc,
    args: { bizId: string; noteId: string; body: string; pinned: boolean; expectedUpdatedAt: string },
): Promise<ClientNoteResult<ClientNote>> {
    // expectedUpdatedAt goes back exactly as the server sent it (microseconds): never through a JS Date
    const { data, error } = await db.rpc('business_client_note_update', {
        p_biz_id: args.bizId,
        p_note_id: args.noteId,
        p_body: args.body,
        p_pinned: args.pinned,
        p_expected_updated_at: args.expectedUpdatedAt,
    });
    if (error) return noteFailure('BusinessClientNoteUpdate', error);
    return noteAnswer('BusinessClientNoteUpdate', data);
}

export async function deleteClientNote(db: ClientCardRpc, args: { bizId: string; noteId: string }): Promise<ClientNoteResult<true>> {
    const { data, error } = await db.rpc('business_client_note_delete', { p_biz_id: args.bizId, p_note_id: args.noteId });
    if (error) return noteFailure('BusinessClientNoteDelete', error);
    if (!isRecord(data) || data.ok !== true) return noteFailure('BusinessClientNoteDelete', { message: 'unexpected answer' });
    return { ok: true, data: true };
}

export async function readPinnedNotes(
    db: ClientCardRpc,
    args: { bizId: string; bookingIds: string[] },
): Promise<ClientNoteResult<ClientPinnedItem[]>> {
    const { data, error } = await db.rpc('business_client_pinned', { p_biz_id: args.bizId, p_booking_ids: args.bookingIds });
    if (error) return noteFailure('BusinessClientPinned', error, m['server.clients.failed']);
    if (!isRecord(data) || !Array.isArray(data.items)) {
        return noteFailure('BusinessClientPinned', { message: 'unexpected answer' }, m['server.clients.failed']);
    }
    return { ok: true, data: data.items as ClientPinnedItem[] };
}

export async function readClientAudit(
    db: ClientCardRpc,
    args: { bizId: string; key: string; limit: number; offset: number },
): Promise<ClientNoteResult<ClientAuditPage>> {
    const { data, error } = await db.rpc('business_client_audit_page', {
        p_biz_id: args.bizId,
        p_key: args.key,
        p_limit: args.limit,
        p_offset: args.offset,
    });
    if (error) return noteFailure('BusinessClientAudit', error, m['server.clients.failed']);
    if (!isRecord(data) || !Array.isArray(data.items)) {
        return noteFailure('BusinessClientAudit', { message: 'unexpected answer' }, m['server.clients.failed']);
    }
    return { ok: true, data: { total: Number(data.total ?? 0), items: data.items as ClientAuditPage['items'] } };
}
