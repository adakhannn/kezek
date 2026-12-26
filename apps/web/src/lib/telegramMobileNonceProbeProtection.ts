/**
 * Too many unknown Telegram sign-in nonces from one address block it for a window. The counter is the shared
 * Upstash one (lib/rateLimitShared), so every Vercel instance sees the same count (audit A17: it used to be a
 * Map inside one instance, emptied by every cold start). A nonce is random and long; when the shared counter
 * cannot be read the request is not blocked: this guard only slows down probing.
 */
import { RATE_LIMIT_MEMORY_CAP } from '@/lib/rateLimit';
import { __resetSharedCountersForTests, peekSharedCounter, recordSharedFailure, type SharedBudget } from '@/lib/rateLimitShared';

export const MAX_INVALID_NONCE_ATTEMPTS = 10;
const WINDOW_MS = 15 * 60 * 1000;

/**
 * The last answer about an address: an open one for a minute, a block until its end. The app asks for the state of a sign-in every 2.5 seconds, and each look
 * at the shared counter is paid for (RATE_LIMITING.md). An unknown nonce on this server drops the answer, so probing gains one try per server at most.
 */
const OPEN_FOR_MS = 60_000;
const known = new Map<string, { blocked: boolean; until: number }>();

function budget(identifier: string): SharedBudget {
    return { scope: 'telegram-nonce-probe', identity: identifier, maxRequests: MAX_INVALID_NONCE_ATTEMPTS, windowMs: WINDOW_MS };
}

export async function isNonceProbeBlocked(identifier: string): Promise<{ blocked: boolean; retryAfterSec?: number }> {
    const now = Date.now();
    let answer = known.get(identifier);
    if (!answer || answer.until <= now) {
        const count = await peekSharedCounter(budget(identifier));
        if ('unavailable' in count) return { blocked: false };
        const blocked = count.count >= MAX_INVALID_NONCE_ATTEMPTS;
        answer = { blocked, until: now + (blocked ? count.ttlMs : OPEN_FOR_MS) };
        if (known.size >= RATE_LIMIT_MEMORY_CAP) known.clear();
        known.set(identifier, answer);
    }
    return answer.blocked ? { blocked: true, retryAfterSec: Math.max(1, Math.ceil((answer.until - now) / 1000)) } : { blocked: false };
}

export async function registerInvalidNonceProbe(identifier: string): Promise<void> {
    known.delete(identifier);
    await recordSharedFailure(budget(identifier));
}

export function __resetNonceProbeProtectionForTests() {
    known.clear();
    __resetSharedCountersForTests();
}
