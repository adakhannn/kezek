import { bizHeaders } from '@/lib/requestedBusinessHeader';

export type Answer<T> = { ok: true; data: T } | { ok: false; message: string | null; code: string | null };

/** One request of the certificates page; the message of a refusal is already in the language of the page. */
export async function askCertificates<T>(path: string, bizId: string | null, init: { body?: unknown; key?: string } = {}): Promise<Answer<T>> {
    try {
        const response = await fetch(path, {
            cache: 'no-store',
            ...(init.body === undefined ? { headers: bizHeaders(bizId) } : {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...bizHeaders(bizId), ...(init.key ? { 'Idempotency-Key': init.key } : {}) },
                body: JSON.stringify(init.body),
            }),
        });
        const json = await response.json() as { ok?: boolean; data?: T; message?: string; details?: { code?: string } };
        if (response.ok && json.ok && json.data) return { ok: true, data: json.data };
        return { ok: false, message: json.message ?? null, code: json.details?.code ?? null };
    } catch {
        return { ok: false, message: null, code: null };
    }
}

/** The key of one sale. `crypto.randomUUID` is absent in old browsers, `getRandomValues` is everywhere. */
export function newSaleKey(): string {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
