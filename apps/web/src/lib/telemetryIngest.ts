import 'server-only';

import { z } from 'zod';

import { createErrorResponse } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import type { DbQueryClient } from '@/lib/supabaseTypes';

/**
 * Shared rules for the public analytics beacons (/api/funnel-events, /admin/api/analytics/track;
 * API-09): a bounded JSON body, bounded identifiers and metadata, and failures that never echo
 * database text.
 */
export const TELEMETRY_MAX_BYTES = 4096;

type ReadResult = { ok: true; value: unknown } | { ok: false; status: 400 | 413 | 415 };

/**
 * Reads at most maxBytes of an application/json body within one second. Only JSON is accepted,
 * which also forces a CORS preflight for cross-site pages (a text/plain POST is a simple request).
 */
export async function readTelemetryJson(req: Request, maxBytes = TELEMETRY_MAX_BYTES): Promise<ReadResult> {
    if (!/^application\/json\b/i.test(req.headers.get('content-type') ?? '')) return { ok: false, status: 415 };
    const declared = Number(req.headers.get('content-length') ?? '');
    if (Number.isFinite(declared) && declared > maxBytes) return { ok: false, status: 413 };

    const reader = req.body?.getReader();
    if (!reader) return { ok: false, status: 400 };
    const decoder = new TextDecoder();
    let bytes = 0;
    let body = '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const read = (async (): Promise<ReadResult> => {
            while (true) {
                const chunk = await reader.read();
                if (chunk.done) break;
                bytes += chunk.value.byteLength;
                if (bytes > maxBytes) return { ok: false, status: 413 };
                body += decoder.decode(chunk.value, { stream: true });
            }
            try {
                return { ok: true, value: JSON.parse(body + decoder.decode()) as unknown };
            } catch {
                return { ok: false, status: 400 };
            }
        })();
        return await Promise.race([read, new Promise<ReadResult>((resolve) => {
            timer = setTimeout(() => {
                void reader.cancel().catch(() => {});
                resolve({ ok: false, status: 400 });
            }, 1000);
        })]);
    } finally {
        if (timer) clearTimeout(timer);
        void reader.cancel().catch(() => {});
    }
}

export function telemetryReadFailure(status: 400 | 413 | 415) {
    const message = status === 415 ? 'Expected application/json' : status === 413 ? 'Event too large' : 'Invalid JSON body';
    return createErrorResponse('validation', message, undefined, status);
}

/** Web session_<ms>_<rand>, crypto.randomUUID() and mobile m_<ms>_<rand>. */
export const telemetrySessionId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** Stored metadata is at most 1 KB of JSON (security package 1): a row stays small on the Free plan. */
export const TELEMETRY_METADATA_MAX_BYTES = 1024;

/** Flat metadata: at most 20 short keys with short scalar values, 1 KB of JSON in all. */
export const telemetryMetadata = z
    .record(z.string().regex(/^[A-Za-z0-9_.-]{1,40}$/), z.union([z.string().max(200), z.number().finite(), z.boolean(), z.null()]))
    .refine((value) => Object.keys(value).length <= 20, { message: 'At most 20 metadata keys' })
    .refine((value) => Buffer.byteLength(JSON.stringify(value), 'utf8') <= TELEMETRY_METADATA_MAX_BYTES, {
        message: 'Metadata is larger than 1 KB',
    });

/** User agents are stored shortened: 256 characters identify a browser. */
export const TELEMETRY_USER_AGENT_MAX = 256;
/** Referrers are stored as origin and path only (no query or fragment), at most 256 characters. */
export const TELEMETRY_REFERRER_MAX = 256;

export const telemetryUserAgent = z.string().max(500).transform((value) => value.slice(0, TELEMETRY_USER_AGENT_MAX));

export const telemetryReferrer = z.string().max(500).transform((value) => {
    try {
        const url = new URL(value);
        return (url.origin + url.pathname).slice(0, TELEMETRY_REFERRER_MAX);
    } catch {
        return value.split(/[?#]/)[0].slice(0, TELEMETRY_REFERRER_MAX);
    }
});

/** The same event of one session for one business is stored once per 10 minutes. */
export const TELEMETRY_DEDUPE_WINDOW_MS = 10 * 60_000;

const DEDUPE_MAX = 10_000;
const recentEvents = new Map<string, number>();

/**
 * 'first' for the first identical event (route, session_id, event_type, biz_id and a discriminator such
 * as the booking or the step) in TELEMETRY_DEDUPE_WINDOW_MS, 'duplicate' after it. No session: never a
 * duplicate. Remembered by this server alone: every page view sends such an event, and the shared limiter
 * is paid for by the command (RATE_LIMITING.md). Another server may store a copy; the reports count sessions.
 */
export function telemetryDedupe(route: string, parts: {
    sessionId?: string | null; eventType: string; bizId?: string | null; discriminator?: string | number | null;
}): 'first' | 'duplicate' {
    if (!parts.sessionId) return 'first';
    const now = Date.now();
    const event = JSON.stringify([route, parts.sessionId, parts.eventType, parts.bizId ?? null, parts.discriminator ?? null]);
    if ((recentEvents.get(event) ?? 0) > now) return 'duplicate';
    if (recentEvents.size >= DEDUPE_MAX) {
        for (const [key, until] of recentEvents) if (until <= now) recentEvents.delete(key);
        if (recentEvents.size >= DEDUPE_MAX) recentEvents.clear();
    }
    recentEvents.set(event, now + TELEMETRY_DEDUPE_WINDOW_MS);
    return 'first';
}

const APPROVAL_TTL_MS = 60_000;
const APPROVAL_CACHE_MAX = 1000;
const approvals = new Map<string, { approved: boolean; until: number }>();

/**
 * Whether events may be stored for this business: it exists and is approved (businesses.is_approved).
 * Cached per instance for a minute, so a flood costs one query per business a minute; null when the
 * database cannot answer.
 */
export async function telemetryBusinessApproved(admin: DbQueryClient, bizId: string): Promise<boolean | null> {
    const now = Date.now();
    const cached = approvals.get(bizId);
    if (cached && cached.until > now) return cached.approved;
    const { data, error } = await admin.from('businesses').select('id').eq('id', bizId).eq('is_approved', true).limit(1);
    if (error) return null;
    const approved = Array.isArray(data) && data.length > 0;
    if (approvals.size >= APPROVAL_CACHE_MAX) approvals.clear();
    approvals.set(bizId, { approved, until: now + APPROVAL_TTL_MS });
    return approved;
}

/** Tests only. */
export function __resetTelemetryMemoryForTests() {
    approvals.clear();
    recentEvents.clear();
}

const REJECTED_CODES = new Set(['23503', '23514', '23502', '22P02', '22007', '22008', '22001']);

/** A refused row is the caller's fault (400); anything else is ours (500). The DB text stays in the log. */
export function telemetryWriteFailure(scope: string, error: { code?: string; message?: string }) {
    logError(scope, 'Event not recorded', { code: error.code, message: error.message });
    return REJECTED_CODES.has(error.code ?? '')
        ? createErrorResponse('validation', 'Event rejected', undefined, 400)
        : createErrorResponse('internal', 'Event not recorded', undefined, 500);
}
