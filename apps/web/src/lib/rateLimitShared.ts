/**
 * Shared counters keyed by a server-verified identity (a normalised phone, a user id, the whole
 * service) instead of the client address: the same Upstash limiter as lib/rateLimit.ts, with its
 * deadline and fail-closed rule (production without Redis denies), so every Vercel instance sees one
 * count. Identities are hashed into the key; nothing personal reaches Redis or the logs.
 */
import { createHash } from 'node:crypto';

import {
    type Budget,
    consumeRateLimitBudgets,
    type RateLimitResult,
    RATE_LIMIT_MEMORY_CAP,
    runOnSharedLimiter,
    __resetRateLimitMemoryForTests,
} from './rateLimit';

export type SharedBudget = {
    /** A fixed name of the counter, e.g. `whatsapp-otp:phone:15m`. */
    scope: string;
    /** The verified identity it counts (hashed). */
    identity: string;
    maxRequests: number;
    windowMs: number;
};

/** A counter value: `count` events in the window that ends in `ttlMs`. */
export type SharedCount = { count: number; ttlMs: number };
export type SharedCountResult = SharedCount | { unavailable: true };

/**
 * One failure: INCR, the window starts with the first failure and restarts once when the count reaches
 * ARGV[2], so the identity stays blocked for a whole window after its last allowed failure.
 */
export const SHARED_FAILURE_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if count == 1 or ttl < 0 or count == tonumber(ARGV[2]) then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {count, ttl}
`;

/** The counter without changing it. */
export const SHARED_PEEK_SCRIPT = `
local count = tonumber(redis.call('GET', KEYS[1]) or '0')
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then ttl = 0 end
return {count, ttl}
`;

const memory = new Map<string, { count: number; resetAt: number }>();

export function sharedKey(scope: string, identity: string): string {
    if (!/^[a-z0-9:-]{1,80}$/.test(scope) || !identity) throw new Error('Invalid shared limiter key');
    return `ratelimit:v2:shared:${scope}:${createHash('sha256').update(identity).digest('hex')}`;
}

function budgetOf(budget: SharedBudget): Budget {
    return { key: sharedKey(budget.scope, budget.identity), maxRequests: budget.maxRequests, windowMs: budget.windowMs };
}

/** Charges all budgets atomically (none when one is exhausted); one result per budget, in order. */
export async function consumeSharedBudgets(budgets: SharedBudget[]): Promise<RateLimitResult[]> {
    try {
        return await consumeRateLimitBudgets(budgets.map(budgetOf));
    } catch {
        // An invalid key is a programming error; deny rather than skip the limit.
        return budgets.map((budget) => ({ success: false, unavailable: true, limit: budget.maxRequests,
            remaining: 0, reset: Date.now() + 1000, retryAfter: 1 }));
    }
}

function parseCount(raw: unknown, windowMs: number): SharedCount {
    if (!Array.isArray(raw) || raw.length !== 2) throw new Error('Invalid limiter response');
    const [count, ttl] = raw as unknown[];
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0
        || typeof ttl !== 'number' || !Number.isSafeInteger(ttl) || ttl < 0 || ttl > windowMs) {
        throw new Error('Invalid limiter counter or expiry');
    }
    return { count, ttlMs: ttl };
}

function memoryEntry(key: string, now: number) {
    const entry = memory.get(key);
    if (entry && entry.resetAt > now) return entry;
    memory.delete(key);
    return undefined;
}

/** Records one failure of `budget.identity`; the count reaching `maxRequests` starts a full block window. */
export async function recordSharedFailure(budget: SharedBudget): Promise<SharedCountResult> {
    const key = sharedKey(budget.scope, budget.identity);
    const outcome = await runOnSharedLimiter(async (redis) =>
        parseCount(await redis.eval<string[], unknown>(SHARED_FAILURE_SCRIPT, [key],
            [String(budget.windowMs), String(budget.maxRequests)]), budget.windowMs));
    if (outcome.kind === 'ok') return outcome.value;
    if (outcome.kind === 'unavailable') return { unavailable: true };
    const now = Date.now();
    let entry = memoryEntry(key, now);
    if (!entry) {
        if (memory.size >= RATE_LIMIT_MEMORY_CAP) return { unavailable: true };
        entry = { count: 0, resetAt: now + budget.windowMs };
        memory.set(key, entry);
    }
    entry.count += 1;
    if (entry.count === budget.maxRequests) entry.resetAt = now + budget.windowMs;
    return { count: entry.count, ttlMs: entry.resetAt - now };
}

/** The current count of `budget.identity` without changing it. */
export async function peekSharedCounter(budget: SharedBudget): Promise<SharedCountResult> {
    const key = sharedKey(budget.scope, budget.identity);
    const outcome = await runOnSharedLimiter(async (redis) =>
        parseCount(await redis.eval<string[], unknown>(SHARED_PEEK_SCRIPT, [key], []), budget.windowMs));
    if (outcome.kind === 'ok') return outcome.value;
    if (outcome.kind === 'unavailable') return { unavailable: true };
    const now = Date.now();
    const entry = memoryEntry(key, now);
    return entry ? { count: entry.count, ttlMs: entry.resetAt - now } : { count: 0, ttlMs: 0 };
}

/** Tests only: forgets the in-process counters of local development (these and lib/rateLimit's). */
export function __resetSharedCountersForTests() {
    memory.clear();
    __resetRateLimitMemoryForTests();
}
