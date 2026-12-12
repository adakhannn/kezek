import type { ClientCard, ClientsPage, ClientSort } from '@/lib/clientCard/clientCardTypes';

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
