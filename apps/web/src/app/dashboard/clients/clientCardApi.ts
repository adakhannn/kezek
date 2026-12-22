import type {
    ClientAuditPage,
    ClientCard,
    ClientDeleteGuestDataResult,
    ClientImportResult,
    ClientImportRow,
    ClientLookupItem,
    ClientNote,
    ClientPinnedItem,
    ClientsPage,
    ClientSort,
} from '@/lib/clientCard/clientCardTypes';

/**
 * Browser calls of the client card routes. POST with a JSON body: the client key (it can hold a phone) never goes
 * into a URL, the history or a log. Errors come back as a kind the screens map to their texts.
 */
export type ClientCardFetchError = 'forbidden' | 'notFound' | 'network';
export type ClientCardFetchResult<T> = { ok: true; data: T } | { ok: false; error: ClientCardFetchError };
async function post<T>(url: string, body: unknown, badRequest: ClientCardFetchError = 'network'): Promise<ClientCardFetchResult<T>> {
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            cache: 'no-store',
        });
        const json = await res.json().catch(() => null);
        if (res.ok && json?.ok) return { ok: true, data: json as T };
        if (res.status === 403) return { ok: false, error: 'forbidden' };
        if (res.status === 404) return { ok: false, error: 'notFound' };
        if (res.status === 400) return { ok: false, error: badRequest };
        return { ok: false, error: 'network' };
    } catch {
        return { ok: false, error: 'network' };
    }
}

export function fetchClientsPage(args: { bizId: string; search: string; sort: ClientSort; limit: number; offset: number }) {
    return post<ClientsPage>('/api/dashboard/clients', {
        bizId: args.bizId,
        search: args.search.trim() || undefined,
        sort: args.sort,
        limit: args.limit,
        offset: args.offset,
    });
}

export function fetchClientCard(args: { bizId: string; key: string; historyLimit: number; historyOffset: number }) {
    // a key the server rejects (CLIENT_CARD_BAD_KEY) is «Клиент не найден», as in the app
    return post<ClientCard>('/api/dashboard/clients/card', args, 'notFound');
}

/** Why a note write failed, from the HTTP status and the CLIENT_* `code` (client card step 2). */
export type ClientNoteWriteError = 'conflict' | 'gone' | 'forbidden' | 'badBody' | 'badBooking' | 'network';
export type ClientNoteWriteResult<T> = { ok: true; data: T } | { ok: false; error: ClientNoteWriteError };

async function write<T>(url: string, body: unknown, pick: (json: Record<string, unknown>) => T): Promise<ClientNoteWriteResult<T>> {
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            cache: 'no-store',
        });
        const json = await res.json().catch(() => null);
        if (res.ok && json?.ok) return { ok: true, data: pick(json) };
        const code = typeof json?.code === 'string' ? json.code : typeof json?.details?.code === 'string' ? json.details.code : '';
        if (res.status === 409 || code === 'CLIENT_NOTE_CONFLICT') return { ok: false, error: 'conflict' };
        if (code === 'CLIENT_NOTE_BAD_BOOKING') return { ok: false, error: 'badBooking' };
        if (res.status === 400) return { ok: false, error: 'badBody' };
        if (res.status === 403) return { ok: false, error: 'forbidden' };
        if (res.status === 404) return { ok: false, error: 'gone' };
        return { ok: false, error: 'network' };
    } catch {
        return { ok: false, error: 'network' };
    }
}

const noteOf = (json: Record<string, unknown>) => json.note as ClientNote;

export function createClientNote(args: { bizId: string; key: string; body: string; pinned: boolean; bookingId: string | null }) {
    return write('/api/dashboard/clients/notes/create', args, noteOf);
}

export function updateClientNote(args: { bizId: string; noteId: string; body: string; pinned: boolean; expectedUpdatedAt: string }) {
    return write('/api/dashboard/clients/notes/update', args, noteOf);
}

export function deleteClientNote(args: { bizId: string; noteId: string }) {
    return write('/api/dashboard/clients/notes/delete', args, () => true as const);
}

export function fetchClientAudit(args: { bizId: string; key: string; limit: number; offset: number }) {
    return post<ClientAuditPage>('/api/dashboard/clients/audit', args, 'notFound');
}

/** Pinned («Важно») notes by booking id; a failure is an empty map (no badge, the list never breaks). */
export async function fetchPinnedNotes(bizId: string, bookingIds: string[]): Promise<Map<string, ClientPinnedItem['notes']>> {
    const ids = [...new Set(bookingIds)].sort();
    const result = new Map<string, ClientPinnedItem['notes']>();
    for (let i = 0; i < ids.length; i += 200) {
        const chunk = await post<{ items: ClientPinnedItem[] }>('/api/dashboard/clients/pinned', { bizId, bookingIds: ids.slice(i, i + 200) });
        if (!chunk.ok) continue;
        for (const item of chunk.data.items) result.set(item.bookingId, item.notes);
    }
    return result;
}

/** Why a step 3 action failed: `invalid` (CLIENT_MERGE_INVALID, with its reason), `mismatch` (the last 4 digits). */
export type ClientMergeActionError = 'invalid' | 'mismatch' | 'notGuest' | 'hasUpcoming' | 'forbidden' | 'notFound' | 'network';
export type ClientMergeActionResult<T> = { ok: true; data: T } | { ok: false; error: ClientMergeActionError; reason?: string };

async function act<T>(url: string, body: unknown): Promise<ClientMergeActionResult<T>> {
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            cache: 'no-store',
        });
        const json = await res.json().catch(() => null);
        if (res.ok && json?.ok) return { ok: true, data: json as T };
        const code = typeof json?.code === 'string' ? json.code : typeof json?.details?.code === 'string' ? json.details.code : '';
        if (code === 'CLIENT_MERGE_INVALID') return { ok: false, error: 'invalid', reason: typeof json?.details?.reason === 'string' ? json.details.reason : undefined };
        if (code === 'CLIENT_DELETE_CONFIRM_MISMATCH') return { ok: false, error: 'mismatch' };
        if (code === 'CLIENT_DELETE_NOT_GUEST') return { ok: false, error: 'notGuest' };
        if (code === 'CLIENT_DELETE_HAS_UPCOMING') return { ok: false, error: 'hasUpcoming' };
        if (res.status === 403) return { ok: false, error: 'forbidden' };
        if (res.status === 404) return { ok: false, error: 'notFound' };
        return { ok: false, error: 'network' };
    } catch {
        return { ok: false, error: 'network' };
    }
}

export function mergeClientCards(args: { bizId: string; sourceKey: string; targetKey: string }) {
    return act<{ rootKey: string }>('/api/dashboard/clients/merge', args);
}

export function unmergeClientCard(args: { bizId: string; key: string }) {
    return act<{ rootKey: string | null }>('/api/dashboard/clients/unmerge', args);
}

export function deleteClientGuestData(args: { bizId: string; key: string; confirmLast4: string }) {
    return act<ClientDeleteGuestDataResult>('/api/dashboard/clients/delete-guest-data', args);
}

/** «Из базы» at the reception and the queue (owner). */
export function lookupClients(args: { bizId: string; q: string }, signal?: AbortSignal) {
    return fetch('/api/dashboard/clients/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
        cache: 'no-store',
        signal,
    }).then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.ok || !Array.isArray(json.items)) throw new Error('LOOKUP_FAILED');
        return json.items as ClientLookupItem[];
    });
}

/** «Загрузить из файла» (owner): `apply` false counts, true adds the new ones. */
export async function importClients(args: { bizId: string; rows: ClientImportRow[]; apply: boolean }):
Promise<{ ok: true; data: ClientImportResult } | { ok: false; error: 'limit' | 'forbidden' | 'network' }> {
    try {
        const res = await fetch('/api/dashboard/clients/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(args),
            cache: 'no-store',
        });
        const json = await res.json().catch(() => null);
        if (res.ok && json?.ok) return { ok: true, data: json as ClientImportResult };
        if (json?.code === 'CLIENT_IMPORT_LIMIT') return { ok: false, error: 'limit' };
        return { ok: false, error: res.status === 403 ? 'forbidden' : 'network' };
    } catch {
        return { ok: false, error: 'network' };
    }
}
