/**
 * Submission limits of the role and business applications (security package 3A, 2 Dec 2026):
 * POST /api/business-applications (a new business) and POST /api/business-role-applications (owner
 * or staff of an existing business). Both need a signed-in account; the database triggers keep the
 * durable rules (open applications per account, cooldowns, blocks; docs/APPLICATION_ANTI_ABUSE_POLICY.md).
 * These counters stop the request volume before any database work:
 *
 *   * per account and kind: business 3 per hour and 5 per 24 hours, role 10 per hour and 20 per 24 hours
 *     (cancelling and re-submitting also counts, so the open-application cap cannot be cycled);
 *   * per client address, both kinds together: 30 per hour and 100 per 24 hours (generous: many
 *     mobile subscribers share one address behind carrier NAT, and every request is also signed in).
 *
 * All four budgets are charged in one atomic step of the shared limiter (lib/rateLimitShared.ts): an
 * exhausted account does not spend its address's allowance, every Vercel instance sees one count,
 * and production without Redis or without a trusted client address denies (fail closed).
 * The request body is read up to APPLICATION_BODY_MAX_BYTES; text fields are cut to their limits in
 * the services (businessApplicationService.ts, businessRoleApplicationService.ts).
 */
import { serverBusinessRu } from '@/app/_components/i18n/dictionaries/serverBusiness.ru';
import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { logWarn } from '@/lib/log';
import { getTrustedRateLimitIdentifier, type RateLimitResult } from '@/lib/rateLimit';
import { consumeSharedBudgets, type SharedBudget } from '@/lib/rateLimitShared';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

export type ApplicationSubmissionKind = 'business' | 'role';

export const APPLICATION_SUBMISSION_LIMITS = {
    business: { hourly: { maxRequests: 3, windowMs: HOUR }, daily: { maxRequests: 5, windowMs: DAY } },
    role: { hourly: { maxRequests: 10, windowMs: HOUR }, daily: { maxRequests: 20, windowMs: DAY } },
    address: { hourly: { maxRequests: 30, windowMs: HOUR }, daily: { maxRequests: 100, windowMs: DAY } },
} as const;

/** The largest accepted JSON body: every field at its limit fits in a few kilobytes. */
export const APPLICATION_BODY_MAX_BYTES = 16 * 1024;

export function applicationSubmissionBudgets(kind: ApplicationSubmissionKind, userId: string, address: string): SharedBudget[] {
    const account = APPLICATION_SUBMISSION_LIMITS[kind];
    const ip = APPLICATION_SUBMISSION_LIMITS.address;
    return [
        { scope: `application-submit:${kind}:user:1h`, identity: userId, ...account.hourly },
        { scope: `application-submit:${kind}:user:24h`, identity: userId, ...account.daily },
        { scope: 'application-submit:ip:1h', identity: address, ...ip.hourly },
        { scope: 'application-submit:ip:24h', identity: address, ...ip.daily },
    ];
}

function json(body: Record<string, unknown>, status: number, retryAfterSec?: number): Response {
    return Response.json(body, {
        status,
        headers: retryAfterSec ? { 'Retry-After': String(retryAfterSec) } : undefined,
    });
}

function unavailableResponse(): Response {
    return json({ ok: false, code: 'service_unavailable', error: 'service_unavailable',
        message: serverCommonRu['server.common.rateLimitUnavailable'] }, 503, 1);
}

/**
 * Charges one submission of `userId` (already authenticated) and the client address. Null when the
 * request may go on; otherwise the 429 or 503 answer in Russian (the route's withLocalizedMessages
 * translates it to the language of the request).
 */
export async function applicationSubmissionLimitResponse(request: Request, kind: ApplicationSubmissionKind, userId: string): Promise<Response | null> {
    const address = getTrustedRateLimitIdentifier(request);
    if (!address || !userId) {
        logWarn('ApplicationLimits', 'Trusted client address unavailable; application denied');
        return unavailableResponse();
    }
    const results: RateLimitResult[] = await consumeSharedBudgets(applicationSubmissionBudgets(kind, userId, address));
    if (results.some((result) => result.unavailable)) return unavailableResponse();
    const denied = results.filter((result) => !result.success);
    if (denied.length === 0) return null;
    const retryAfterSec = Math.max(...denied.map((result) => result.retryAfter ?? 1));
    const minutes = Math.max(1, Math.ceil(retryAfterSec / 60));
    return json({
        ok: false,
        code: 'rate_limited',
        error: 'rate_limit_exceeded',
        message: serverBusinessRu['server.business.applicationRateLimited'].replace('{minutes}', String(minutes)),
        retryAfter: retryAfterSec,
    }, 429, retryAfterSec);
}

export type ApplicationBody<T> = { ok: true; input: T } | { ok: false; response: Response };

/**
 * The JSON object of an application request, read up to APPLICATION_BODY_MAX_BYTES: a larger body is
 * 413 before it is parsed, anything but a JSON object is the route's own 400 (`invalidResponse`).
 */
export async function readApplicationBody<T extends object>(request: Request, invalidResponse: () => Response): Promise<ApplicationBody<T>> {
    const tooLarge = (): ApplicationBody<T> => ({
        ok: false,
        response: json({ ok: false, code: 'payload_too_large', message: serverBusinessRu['server.business.applicationTooLarge'] }, 413),
    });
    const declared = Number(request.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > APPLICATION_BODY_MAX_BYTES) return tooLarge();
    let text: string;
    try {
        text = await request.text();
    } catch {
        return { ok: false, response: invalidResponse() };
    }
    if (new TextEncoder().encode(text).length > APPLICATION_BODY_MAX_BYTES) return tooLarge();
    try {
        const parsed: unknown = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, response: invalidResponse() };
        return { ok: true, input: parsed as T };
    } catch {
        return { ok: false, response: invalidResponse() };
    }
}
