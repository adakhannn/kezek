/**
 * Too many unknown Telegram sign-in nonces from one address block it for a window. The counter is the shared
 * Upstash one (lib/rateLimitShared), so every Vercel instance sees the same count (audit A17: it used to be a
 * Map inside one instance, emptied by every cold start). A nonce is random and long; when the shared counter
 * cannot be read the request is not blocked: this guard only slows down probing.
 */
import { __resetSharedCountersForTests, peekSharedCounter, recordSharedFailure, type SharedBudget } from '@/lib/rateLimitShared';

export const MAX_INVALID_NONCE_ATTEMPTS = 10;
const WINDOW_MS = 15 * 60 * 1000;

function budget(identifier: string): SharedBudget {
    return { scope: 'telegram-nonce-probe', identity: identifier, maxRequests: MAX_INVALID_NONCE_ATTEMPTS, windowMs: WINDOW_MS };
}

export async function isNonceProbeBlocked(identifier: string): Promise<{ blocked: boolean; retryAfterSec?: number }> {
    const count = await peekSharedCounter(budget(identifier));
    if ('unavailable' in count || count.count < MAX_INVALID_NONCE_ATTEMPTS) return { blocked: false };
    return { blocked: true, retryAfterSec: Math.max(1, Math.ceil(count.ttlMs / 1000)) };
}

export async function registerInvalidNonceProbe(identifier: string): Promise<void> {
    await recordSharedFailure(budget(identifier));
}

export function __resetNonceProbeProtectionForTests() {
    __resetSharedCountersForTests();
}
