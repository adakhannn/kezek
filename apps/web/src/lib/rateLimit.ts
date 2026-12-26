import { createHash } from 'node:crypto';
import { isIP } from 'node:net';

import type { Redis } from '@upstash/redis';
import { NextResponse } from 'next/server';

import { logError, logWarn } from './log';
import { localizeApiResponse } from './serverMessages';

export type RateLimitConfig = {
    maxRequests: number;
    windowMs: number;
    /** Only a verified server-side identity may override the ingress identifier. */
    identifier?: string;
    /** Optional bounded sub-action, in addition to the mandatory route template. */
    keyPrefix?: string;
    /**
     * A request that carries a session (Bearer token or Supabase auth cookie) is counted per session
     * with `maxRequests`, plus a looser per-address backstop of `maxRequests × SESSION_INGRESS_MULTIPLIER`;
     * a request without one keeps the plain per-address budget. For routes whose handler requires a
     * signed-in user: many people behind one mobile-operator address (CGNAT) no longer share one budget.
     */
    perSession?: boolean;
    /**
     * The same two budgets for a request without a session that carries a long random secret of its own: the sign-in attempt a phone asks about every few
     * seconds. Several people signing in behind one address (the Wi-Fi of a salon) do not stop each other. Like a session it is not a verified identity.
     */
    credential?: string;
};
export type RateLimitResult = {
    success: boolean;
    limit: number;
    remaining: number;
    reset: number;
    retryAfter?: number;
    unavailable?: boolean;
};
export const RATE_LIMIT_TIMEOUT_MS = 1000;
export const RATE_LIMIT_MEMORY_CAP = 10000;
/** The per-address backstop of a `perSession` or `credential` budget, as a multiple of it. */
export const SESSION_INGRESS_MULTIPLIER = 20;

const SESSION_COOKIE = /^sb-.+-auth-token(?:\.\d+)?$/;

/**
 * A hash of the credential the request presents (the app's Bearer access token, else the website's
 * Supabase auth cookies), or undefined without one. Not a verified identity: the handler still checks
 * it, and a made-up credential only gets its own bucket inside the per-address backstop. It cannot be
 * used to spend another person's budget, because that needs their exact token.
 */
export function getSessionRateLimitKey(req: Request): string | undefined {
    const authorization = req.headers.get('authorization')?.trim();
    const bearer = authorization?.match(/^Bearer\s+(\S{20,4096})$/i)?.[1];
    if (bearer) return createHash('sha256').update(`bearer:${bearer}`).digest('hex');
    const cookies = (req.headers.get('cookie') ?? '').split(';')
        .map((part) => part.trim())
        .map((part) => [part.slice(0, part.indexOf('=')), part.slice(part.indexOf('=') + 1)] as const)
        .filter(([name, value]) => SESSION_COOKIE.test(name) && value.length >= 20)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    if (cookies.length === 0) return undefined;
    return createHash('sha256').update(`cookie:${cookies.map(([name, value]) => `${name}=${value}`).join(';')}`).digest('hex');
}

// One atomic operation repairs orphan counters and never refreshes a live window.
// Multiple verified principal/tenant budgets are charged in the same EVAL request.
export const RATE_LIMIT_SCRIPT = `
local result = {}
local blocked = false
for i, key in ipairs(KEYS) do
  local count = tonumber(redis.call('GET', key) or '0')
  local ttl = redis.call('PTTL', key)
  if ttl == -1 then
    redis.call('PEXPIRE', key, ARGV[i])
    ttl = tonumber(ARGV[i])
  end
  if count >= tonumber(ARGV[#KEYS + i]) then blocked = true end
  result[#result + 1] = count + 1
  result[#result + 1] = ttl < 0 and tonumber(ARGV[i]) or ttl
end
-- An exhausted user's retries must not spend the shared tenant allowance.
if blocked then return result end
result = {}
for i, key in ipairs(KEYS) do
  local count = redis.call('INCR', key)
  local ttl = redis.call('PTTL', key)
  if count == 1 or ttl < 0 then
    redis.call('PEXPIRE', key, ARGV[i])
    ttl = tonumber(ARGV[i])
  end
  result[#result + 1] = count
  result[#result + 1] = ttl
end
return result
`;

const memory = new Map<string, { count: number; resetAt: number }>();
export type Budget = { key: string; maxRequests: number; windowMs: number };

/** Compatibility for mobile auth attempt fingerprints only, not a trusted rate-limit identity. */
export function getRateLimitIdentifier(req: Request): string {
    return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
        || req.headers.get('x-real-ip') || req.headers.get('cf-connecting-ip') || 'unknown';
}

/** The operator must also ensure the ingress removes/overwrites client-supplied values. */
export function getTrustedRateLimitIdentifier(req: Request): string | undefined {
    const header = process.env.RATE_LIMIT_TRUSTED_IP_HEADER;
    if (!header) return process.env.NODE_ENV === 'production' ? undefined : 'development-local';
    if (!['x-forwarded-for', 'x-real-ip', 'cf-connecting-ip', 'x-vercel-forwarded-for'].includes(header)) return undefined;
    const value = req.headers.get(header)?.trim();
    // An arbitrary proxy chain is not evidence of the client address. Require a single,
    // validated address written by the configured ingress, not first-value guessing.
    return value && isIP(value) ? value : undefined;
}

function validConfig(config: RateLimitConfig): boolean {
    return Number.isSafeInteger(config.maxRequests) && config.maxRequests > 0
        && Number.isSafeInteger(config.windowMs) && config.windowMs > 0 && config.windowMs <= 86400000;
}
function budgetFor(req: Request, routeId: string, config: RateLimitConfig, identity: string, scope = 'ingress'): Budget {
    if (!routeId || !routeId.startsWith('/') || routeId.includes('?') || !validConfig(config)) {
        throw new Error('Invalid rate-limit configuration');
    }
    const digest = createHash('sha256').update(JSON.stringify([scope, identity])).digest('hex');
    return { key: `ratelimit:v2:${req.method.toUpperCase()}:${routeId}:${config.keyPrefix ?? ''}:${digest}`,
        maxRequests: config.maxRequests, windowMs: config.windowMs };
}
function unavailable(config: Pick<RateLimitConfig, 'maxRequests'>): RateLimitResult {
    return { success: false, unavailable: true, limit: config.maxRequests, remaining: 0,
        reset: Date.now() + 1000, retryAfter: 1 };
}
function resultFor(count: number, ttl: number, budget: Budget, now: number): RateLimitResult {
    return { success: count <= budget.maxRequests, limit: budget.maxRequests,
        remaining: Math.max(0, budget.maxRequests - count), reset: now + ttl,
        ...(count > budget.maxRequests ? { retryAfter: Math.max(1, Math.ceil(ttl / 1000)) } : {}) };
}
function memoryBudgets(budgets: Budget[]): RateLimitResult[] {
    const now = Date.now();
    if (memory.size + budgets.length > RATE_LIMIT_MEMORY_CAP) {
        for (const [key, entry] of memory) if (entry.resetAt <= now) memory.delete(key);
        const missing = budgets.filter(budget => !memory.has(budget.key)).length;
        // Evicting an active counter would let key churn bypass the limit.
        if (memory.size + missing > RATE_LIMIT_MEMORY_CAP) return budgets.map(unavailable);
    }
    if (budgets.some(budget => {
        const entry = memory.get(budget.key);
        return entry && entry.resetAt > now && entry.count >= budget.maxRequests;
    })) {
        return budgets.map(budget => {
            const entry = memory.get(budget.key);
            return resultFor(entry && entry.resetAt > now ? entry.count + 1 : 1,
                entry && entry.resetAt > now ? entry.resetAt - now : budget.windowMs, budget, now);
        });
    }
    return budgets.map(budget => {
        let entry = memory.get(budget.key);
        if (!entry || entry.resetAt <= now) {
            entry = { count: 0, resetAt: now + budget.windowMs };
            memory.set(budget.key, entry);
        }
        entry.count++;
        return resultFor(entry.count, entry.resetAt - now, budget, now);
    });
}
export type SharedLimiterOutcome<T> = { kind: 'ok'; value: T } | { kind: 'memory' } | { kind: 'unavailable' };

/**
 * Runs one operation on the shared Upstash limiter under RATE_LIMIT_TIMEOUT_MS. `memory` only outside
 * production with no Redis configured at all (local development and tests); `unavailable` (already
 * logged) when production or a half-configured Redis has no limiter, or the operation fails or throws:
 * the caller must then deny (fail closed).
 */
export async function runOnSharedLimiter<T>(
    operation: (redis: { eval: Redis['eval'] }) => Promise<T>,
): Promise<SharedLimiterOutcome<T>> {
    const { getUpstashRedisUrl, getUpstashRedisToken } = await import('./env');
    const url = getUpstashRedisUrl();
    const token = getUpstashRedisToken();
    if (!url || !token) {
        if (process.env.NODE_ENV !== 'production' && !url && !token) return { kind: 'memory' };
        // Production (or a half-configured Redis) without the shared limiter denies every request.
        logError('RateLimit', 'Shared limiter not configured; request denied');
        return { kind: 'unavailable' };
    }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const pending = (async () => {
            const { Redis: RedisClient } = await import('@upstash/redis');
            const redis = new RedisClient({ url, token, retry: false, enableAutoPipelining: false,
                enableTelemetry: false, signal: controller.signal });
            return operation(redis);
        })();
        const deadline = new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => { controller.abort(); reject(new Error('Rate-limit deadline exceeded')); }, RATE_LIMIT_TIMEOUT_MS);
        });
        return { kind: 'ok', value: await Promise.race([pending, deadline]) };
    } catch {
        // Do not log credentials, raw client identifiers or provider response bodies.
        logError('RateLimit', 'Shared limiter unavailable; request denied');
        return { kind: 'unavailable' };
    } finally { if (timer) clearTimeout(timer); }
}

/** Charges every budget atomically (none when one is exhausted); one result per budget, in order. */
export async function consumeRateLimitBudgets(budgets: Budget[]): Promise<RateLimitResult[]> {
    const outcome = await runOnSharedLimiter(async (redis) => {
        const raw = await redis.eval<number[], unknown>(RATE_LIMIT_SCRIPT, budgets.map(budget => budget.key),
            [...budgets.map(budget => budget.windowMs), ...budgets.map(budget => budget.maxRequests)]);
        if (!Array.isArray(raw) || raw.length !== budgets.length * 2) throw new Error('Invalid limiter response');
        const now = Date.now();
        return budgets.map((budget, index) => {
            const count: unknown = raw[index * 2];
            const ttl: unknown = raw[index * 2 + 1];
            if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1
                || typeof ttl !== 'number' || !Number.isSafeInteger(ttl) || ttl < 0 || ttl > budget.windowMs) {
                throw new Error('Invalid limiter counter or expiry');
            }
            return resultFor(count, ttl, budget, now);
        });
    });
    if (outcome.kind === 'memory') return memoryBudgets(budgets);
    if (outcome.kind === 'unavailable') return budgets.map(unavailable);
    return outcome.value;
}
function combine(results: RateLimitResult[]): RateLimitResult {
    return results.find(result => result.unavailable) ?? results.find(result => !result.success) ?? results[0];
}

export async function checkRateLimit(req: Request, config: RateLimitConfig, routeId: string): Promise<RateLimitResult> {
    try {
        const identifier = config.identifier ?? getTrustedRateLimitIdentifier(req);
        if (!identifier) {
            logWarn('RateLimit', 'Trusted client address unavailable; request denied');
            return unavailable(config);
        }
        const session = config.identifier ? undefined : config.credential || (config.perSession ? getSessionRateLimitKey(req) : undefined);
        if (session) {
            // Per session first (its numbers go to the headers), then the shared-address backstop.
            return combine(await consumeRateLimitBudgets([
                budgetFor(req, routeId, config, session, 'session'),
                budgetFor(req, routeId, { ...config, maxRequests: config.maxRequests * SESSION_INGRESS_MULTIPLIER },
                    identifier, 'session-ingress'),
            ]));
        }
        return combine(await consumeRateLimitBudgets([budgetFor(req, routeId, config, identifier,
            config.identifier ? 'verified-identifier' : 'ingress')]));
    } catch (error) {
        try { logError('RateLimit', 'Limiter check failed', error); } catch { /* stay closed */ }
        return unavailable(config);
    }
}

/** Call only after authentication and tenant authorization; never pass decoded JWT claims. */
export async function checkVerifiedPrincipalRateLimit(req: Request, routeId: `/${string}`,
    principal: { userId: string; bizId: string }, config: RateLimitConfig): Promise<RateLimitResult> {
    if (!principal.userId || !principal.bizId) return unavailable(config);
    try {
        return combine(await consumeRateLimitBudgets([
            budgetFor(req, routeId, config, `${principal.bizId}:${principal.userId}`, 'principal'),
            budgetFor(req, routeId, { ...config, maxRequests: config.maxRequests * 60 }, principal.bizId, 'tenant'),
        ]));
    } catch (error) {
        try { logError('RateLimit', 'Limiter check failed', error); } catch { /* stay closed */ }
        return unavailable(config);
    }
}

/**
 * Budgets of one verified user across every business (the client booking chat: a minute and a day, docs/assistant/
 * ASSISTANT.md §v3), charged atomically: none is charged when one is exhausted. Call only after authentication.
 */
export async function checkVerifiedUserRateLimits(req: Request, routeId: `/${string}`, userId: string,
    configs: RateLimitConfig[]): Promise<RateLimitResult> {
    if (!userId || configs.length === 0) return unavailable(configs[0] ?? { maxRequests: 1 });
    try {
        return combine(await consumeRateLimitBudgets(configs.map((config, index) => budgetFor(req, routeId, config, userId, `user:${index}`))));
    } catch (error) {
        try { logError('RateLimit', 'Limiter check failed', error); } catch { /* stay closed */ }
        return unavailable(configs[0]);
    }
}

/**
 * Limits counted by this server alone, for a question that an open page repeats by itself all day (the tablet of a reception, docs/RECEPTION_DESK.md; the
 * walk-in queue; the messages of clients): a command to the shared limiter for each would cost more than the question itself. Several servers count apart, so
 * this holds back a page that went wrong and is no lock: the route itself has to know its caller by a secret. `address` is counted per trusted address, every
 * other one per the caller it names: a device's key, a session (a made-up one only gets a bucket of its own inside the address).
 */
export function checkMemoryRateLimits(req: Request, routeId: string, address: RateLimitConfig, callers: Array<RateLimitConfig & { identifier: string }>): RateLimitResult {
    const identifier = getTrustedRateLimitIdentifier(req);
    if (!identifier) {
        logWarn('RateLimit', 'Trusted client address unavailable; request denied');
        return unavailable(address);
    }
    return combine(memoryBudgets([
        budgetFor(req, routeId, address, identifier, 'memory-ingress'),
        ...callers.map((config, index) => budgetFor(req, routeId, config, config.identifier, `memory:${index}`)),
    ]));
}

export function rateLimitDeniedResponse(result: RateLimitResult): NextResponse {
    // The cause is logged where the check failed; this line ties it to the 503 the client gets.
    // A throwing logger must not turn the fail-closed answer into an exception.
    if (result.unavailable) {
        try { logWarn('RateLimit', 'Request denied: limiter unavailable'); } catch { /* stay closed */ }
    }
    return new NextResponse(JSON.stringify({ ok: false,
        error: result.unavailable ? 'service_unavailable' : 'rate_limit_exceeded',
        message: result.unavailable ? 'Проверка лимитов временно недоступна. Повторите позже.'
            : `Превышен лимит запросов. Попробуйте через ${result.retryAfter} секунд.`,
        retryAfter: result.retryAfter,
    }), { status: result.unavailable ? 503 : 429, headers: {
        'Content-Type': 'application/json', 'Retry-After': String(result.retryAfter ?? 1),
        'X-RateLimit-Limit': String(result.limit), 'X-RateLimit-Remaining': String(result.remaining),
        'X-RateLimit-Reset': String(result.reset),
    } });
}

async function answerWithin(result: RateLimitResult, handler: () => Promise<Response>): Promise<Response> {
    // Messages in the language of the request (FE-10); a response withErrorHandler localized is kept.
    if (!result.success) return localizeApiResponse(rateLimitDeniedResponse(result));
    const response = await localizeApiResponse(await handler());
    const headers = new Headers(response.headers);
    // A narrower authenticated budget inside the handler takes precedence.
    if (!headers.has('X-RateLimit-Limit')) {
        headers.set('X-RateLimit-Limit', String(result.limit));
        headers.set('X-RateLimit-Remaining', String(result.remaining));
        headers.set('X-RateLimit-Reset', String(result.reset));
    }
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export async function withRateLimit(req: Request, config: RateLimitConfig,
    handler: () => Promise<Response>, routeId: string): Promise<Response> {
    return answerWithin(await checkRateLimit(req, config, routeId), handler);
}

/**
 * `withRateLimit` for a read that an open page repeats by itself (the walk-in queue, every 15 seconds): the same budgets, counted by this server alone, so
 * a page left open all day spends no commands of the shared limiter. What such a count holds back and what it does not: `checkMemoryRateLimits`.
 */
export async function withPolledRateLimit(req: Request, config: RateLimitConfig,
    handler: () => Promise<Response>, routeId: string): Promise<Response> {
    const session = getSessionRateLimitKey(req);
    const address = session ? { ...config, keyPrefix: 'sessions', maxRequests: config.maxRequests * SESSION_INGRESS_MULTIPLIER } : config;
    return answerWithin(checkMemoryRateLimits(req, routeId, address, session ? [{ ...config, identifier: session }] : []), handler);
}

/**
 * Numbers and the reasoning per route: RATE_LIMITING.md and docs/OPERATIONS.md (security package 3B).
 * `critical` and `normal` are per session for signed-in requests (address backstop ×20); anonymous
 * requests on them, and every `public`/`auth` route, are per address.
 */
export const RateLimitConfigs = {
    public: { maxRequests: 10, windowMs: 60000 },
    // Anonymous catalogue reads (map, nearby, the app's business list): a whole CGNAT pool shares one address.
    publicRead: { maxRequests: 300, windowMs: 60000 },
    critical: { maxRequests: 5, windowMs: 60000, perSession: true },
    normal: { maxRequests: 30, windowMs: 60000, perSession: true },
    auth: { maxRequests: 5, windowMs: 15 * 60000 },
    // Shared NAT admission for authenticated mutations; principal budgets remain 5/30.
    authenticatedIngress: { maxRequests: 600, windowMs: 60000 },
    // Analytics beacons: several per booking step, often behind shared mobile NAT (API-09).
    // Lowered from 120 (security package 1): identical events are also deduplicated (telemetryIngest).
    telemetry: { maxRequests: 30, windowMs: 60000 },
} as const;

/** Tests only: forgets the in-process counters that stand in for Redis in local development. */
export function __resetRateLimitMemoryForTests() {
    memory.clear();
}

export function routeRateLimit(routeId: string, baseConfig: RateLimitConfig, overrides?: Partial<RateLimitConfig>): RateLimitConfig {
    return { ...baseConfig, ...overrides, keyPrefix: routeId };
}
