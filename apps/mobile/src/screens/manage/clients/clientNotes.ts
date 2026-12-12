import { useQuery } from '@tanstack/react-query';

import type { MobileI18nKey } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { getApiErrorStatus } from '../../../lib/errors';

/*
 * Client card step 2 (STEP2_CONTRACT): the viewer of a card (manager or the client's master), the salon's
 * notes about a client, and the «Важно» (pinned) notes of the bookings a list shows. Every call is a POST
 * with a JSON body; a note's text is never logged, sent to Sentry or to analytics.
 */

/** Trimmed note text: 1..1000 characters (the server checks the same). */
export const CLIENT_NOTE_MAX = 1000;
/** The pinned endpoint takes up to 200 booking ids per call. */
export const PINNED_BATCH_MAX = 200;

export type CardViewerRole = 'manager' | 'staff';
export type CardViewer = {
    role: CardViewerRole;
    canSeeMoney: boolean;
    canManageAllNotes: boolean;
    /** Step 3: «Склеить» / «Разъединить» (managers; only when the server says so). */
    canMerge: boolean;
    /** Step 3: «Удалить данные клиента» on a guest root card (managers; only when the server says so). */
    canDeleteGuestData: boolean;
};

export type ClientNote = {
    id: string;
    body: string;
    pinned: boolean;
    bookingId: string | null;
    createdAt: string;
    updatedAt: string;
    edited: boolean;
    author: { name: string | null; isMe: boolean };
    canEdit: boolean;
    canDelete: boolean;
};

export type PinnedNote = { id: string; body: string };
/** bookingId → the pinned notes of that booking's client (bookings without any are absent). */
export type PinnedByBooking = Readonly<Record<string, PinnedNote[]>>;

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
function payload(raw: unknown): Json {
    if (!isRecord(raw)) return {};
    return isRecord(raw.data) ? raw.data : raw;
}

/**
 * The viewer of a card. A step 1 server sends none: it served managers only, so that is the default.
 * A staff viewer never sees the business's money and manages only their own notes, whatever the flags say.
 */
export function parseCardViewer(value: unknown): CardViewer {
    if (!isRecord(value)) return { role: 'manager', canSeeMoney: true, canManageAllNotes: true, canMerge: false, canDeleteGuestData: false };
    const role: CardViewerRole = value.role === 'staff' ? 'staff' : 'manager';
    return {
        role,
        canSeeMoney: role === 'manager' && value.canSeeMoney !== false,
        canManageAllNotes: role === 'manager' && value.canManageAllNotes !== false,
        // Irreversible or structural actions need the server's explicit yes (an older server sends no flag).
        canMerge: role === 'manager' && value.canMerge === true,
        canDeleteGuestData: role === 'manager' && value.canDeleteGuestData === true,
    };
}

export function parseClientNote(value: unknown): ClientNote | null {
    if (!isRecord(value)) return null;
    const id = str(value.id);
    const body = typeof value.body === 'string' ? value.body : null;
    const createdAt = str(value.createdAt);
    if (!id || body === null || !createdAt) return null;
    const author = isRecord(value.author) ? value.author : {};
    return {
        id,
        body,
        pinned: value.pinned === true,
        bookingId: str(value.bookingId),
        createdAt,
        updatedAt: str(value.updatedAt) ?? createdAt,
        edited: value.edited === true,
        author: { name: str(author.name), isMe: author.isMe === true },
        canEdit: value.canEdit === true,
        canDelete: value.canDelete === true,
    };
}

/** Pinned first, then the newest first (the server's order, enforced for a stale or merged list). */
export function sortClientNotes(notes: readonly ClientNote[]): ClientNote[] {
    return [...notes].sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.createdAt.localeCompare(a.createdAt);
    });
}

/** The notes of a card answer; null when the server does not have notes yet (a step 1 server). */
export function parseClientNotes(value: unknown): ClientNote[] | null {
    if (!Array.isArray(value)) return null;
    return sortClientNotes(value.map(parseClientNote).filter((note): note is ClientNote => !!note));
}

/** What the form may save: trimmed length within 1..1000. */
export function noteTextState(text: string): { length: number; tooLong: boolean; canSave: boolean } {
    const length = text.trim().length;
    return { length, tooLong: length > CLIENT_NOTE_MAX, canSave: length > 0 && length <= CLIENT_NOTE_MAX };
}

// ---------------------------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------------------------

async function post(endpoint: string, body: Json): Promise<unknown> {
    return apiRequest<unknown>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json' },
    });
}

function noteOf(raw: unknown): ClientNote {
    const note = parseClientNote(payload(raw).note);
    if (!note) throw new Error('client note: bad answer');
    return note;
}

export async function createClientNote(input: { bizId: string; key: string; body: string; pinned: boolean; bookingId?: string | null }): Promise<ClientNote> {
    const body: Json = { bizId: input.bizId, key: input.key, body: input.body.trim(), pinned: input.pinned };
    if (input.bookingId) body.bookingId = input.bookingId;
    return noteOf(await post('/api/dashboard/clients/notes/create', body));
}

export async function updateClientNote(input: { bizId: string; noteId: string; body: string; pinned: boolean; expectedUpdatedAt: string }): Promise<ClientNote> {
    return noteOf(await post('/api/dashboard/clients/notes/update', {
        bizId: input.bizId,
        noteId: input.noteId,
        body: input.body.trim(),
        pinned: input.pinned,
        expectedUpdatedAt: input.expectedUpdatedAt,
    }));
}

export async function deleteClientNote(input: { bizId: string; noteId: string }): Promise<void> {
    await post('/api/dashboard/clients/notes/delete', { bizId: input.bizId, noteId: input.noteId });
}

/** Why a note write failed: the form keeps the typed text in every case. */
export type NoteFailure = 'conflict' | 'forbidden' | 'notFound' | 'badBody' | 'badBooking' | 'network' | 'failed';

export function noteFailure(error: unknown): NoteFailure {
    const status = getApiErrorStatus(error);
    const details = isRecord(error) && isRecord((error as Json).details) ? (error as { details: Json }).details : {};
    const codes = [details.error, details.code, details.message]
        .filter((value): value is string => typeof value === 'string')
        .join(' ');
    if (status === 409 || /CLIENT_NOTE_CONFLICT/.test(codes) || details.error === 'conflict') return 'conflict';
    if (/CLIENT_NOTE_BAD_BOOKING/.test(codes)) return 'badBooking';
    if (status === 403 || /CLIENT_NOTE_FORBIDDEN|CLIENT_CARD_FORBIDDEN/.test(codes)) return 'forbidden';
    if (status === 404 || /CLIENT_NOTE_NOT_FOUND|CLIENT_CARD_NOT_FOUND/.test(codes)) return 'notFound';
    if (status === 400 || status === 422 || /CLIENT_NOTE_BAD_BODY/.test(codes)) return 'badBody';
    if (status === undefined) return 'network';
    return 'failed';
}

export const NOTE_FAILURE_TEXT: Record<NoteFailure, MobileI18nKey> = {
    conflict: 'clientCard.notes.error.conflict',
    forbidden: 'clientCard.notes.error.forbidden',
    notFound: 'clientCard.notes.error.notFound',
    badBody: 'clientCard.notes.error.badBody',
    badBooking: 'clientCard.notes.error.badBooking',
    network: 'clientCard.notes.error.network',
    failed: 'clientCard.notes.error.failed',
};

// ---------------------------------------------------------------------------------------------
// «Важно»: pinned notes of the bookings of a list
// ---------------------------------------------------------------------------------------------

export function parsePinned(raw: unknown): Record<string, PinnedNote[]> {
    const result: Record<string, PinnedNote[]> = {};
    for (const item of list(payload(raw).items).filter(isRecord)) {
        const bookingId = str(item.bookingId);
        if (!bookingId) continue;
        const notes = list(item.notes).filter(isRecord).flatMap((note): PinnedNote[] => {
            const id = str(note.id);
            const body = str(note.body);
            return id && body ? [{ id, body }] : [];
        });
        if (notes.length > 0) result[bookingId] = notes;
    }
    return result;
}

/** The distinct booking ids, sorted, so that one visible list is one cache entry whatever its order. */
export function pinnedBookingIds(ids: readonly (string | null | undefined)[]): string[] {
    return [...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0))].sort();
}

/** One POST per visible list (more only past 200 bookings, the endpoint's cap). */
export async function fetchPinnedNotes(bizId: string, bookingIds: readonly string[]): Promise<Record<string, PinnedNote[]>> {
    const ids = pinnedBookingIds(bookingIds);
    const result: Record<string, PinnedNote[]> = {};
    for (let start = 0; start < ids.length; start += PINNED_BATCH_MAX) {
        const chunk = ids.slice(start, start + PINNED_BATCH_MAX);
        Object.assign(result, parsePinned(await post('/api/dashboard/clients/pinned', { bizId, bookingIds: chunk })));
    }
    return result;
}

export const PINNED_QUERY_ROOT = 'client-pinned-notes';

const EMPTY: PinnedByBooking = Object.freeze({});

/**
 * The «Важно» notes of the bookings a list shows. The badge is a hint: a failure shows no badge and never
 * blocks the list. Note writes invalidate [PINNED_QUERY_ROOT].
 */
export function usePinnedNotes(bizId: string | null | undefined, bookingIds: readonly (string | null | undefined)[]): PinnedByBooking {
    const ids = pinnedBookingIds(bookingIds);
    const query = useQuery({
        queryKey: [PINNED_QUERY_ROOT, bizId, ids],
        queryFn: () => fetchPinnedNotes(bizId as string, ids),
        enabled: !!bizId && ids.length > 0,
        staleTime: 60_000,
        retry: 1,
    });
    return query.data ?? EMPTY;
}

/** The pinned texts of one booking, one per line, for a details screen or a shift line. */
export function pinnedText(pinned: PinnedByBooking, bookingId: string | null | undefined): string | null {
    const notes = bookingId ? pinned[bookingId] : undefined;
    return notes && notes.length > 0 ? notes.map((note) => note.body).join('\n') : null;
}
