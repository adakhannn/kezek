/**
 * Cloudflare Turnstile (security package 2): configuration and server-side token verification.
 *
 * The captcha is ON only when TURNSTILE_SECRET_KEY is set; without it every caller behaves as before
 * (the database guest limits of 20261201090000 still apply). NEXT_PUBLIC_TURNSTILE_SITE_KEY is the
 * public key the browser widget renders with. Server only: the secret never reaches the client.
 */
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';

import { getPublicSiteHost } from '@/lib/siteOrigin';

export const TURNSTILE_SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const TURNSTILE_VERIFY_TIMEOUT_MS = 3_000;
/** The request header that carries the widget token (not the body: the booking payload hash stays the same). */
export const TURNSTILE_TOKEN_HEADER = 'X-Turnstile-Token';
/** Cloudflare's documented maximum token length. */
const MAX_TOKEN_LENGTH = 2048;

/**
 * Cloudflare's documented test secrets (always pass / always fail / token already spent). Their
 * dummy answers carry no real hostname or action, so those two checks are skipped for them.
 */
const TEST_SECRETS = new Set([
    '1x0000000000000000000000000000000AA',
    '2x0000000000000000000000000000000AA',
    '3x0000000000000000000000000000000AA',
]);

export function getTurnstileSecretKey(): string | null {
    const value = process.env.TURNSTILE_SECRET_KEY?.trim();
    return value ? value : null;
}

/** The captcha is enforced only when the server holds a secret. */
export function isTurnstileEnabled(): boolean {
    return getTurnstileSecretKey() !== null;
}

export type TurnstileVerdict =
    /** Cloudflare confirmed the token for this host and action. */
    | { outcome: 'pass' }
    /** The token is missing, invalid, spent, or for another host or action: refuse the request. */
    | { outcome: 'fail'; reason: string }
    /** Cloudflare could not answer (network, timeout, 5xx, our configuration): the caller fails open. */
    | { outcome: 'unavailable'; reason: string };

/** Error codes that mean the visitor's token is bad; every other code is our side or Cloudflare's. */
const TOKEN_ERROR_CODES = new Set(['missing-input-response', 'invalid-input-response', 'timeout-or-duplicate']);

export type VerifyTurnstileOptions = {
    token: string;
    secret: string;
    expectedAction: string;
    allowedHostnames: readonly string[];
    remoteIp?: string;
    /**
     * Sent to Cloudflare so that verifying the same token again (a network retry of the same booking
     * request) returns the first answer instead of timeout-or-duplicate.
     */
    idempotencyKey?: string;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
};

type SiteverifyAnswer = {
    success?: unknown;
    'error-codes'?: unknown;
    hostname?: unknown;
    action?: unknown;
};

export async function verifyTurnstileToken(options: VerifyTurnstileOptions): Promise<TurnstileVerdict> {
    const { token, secret, expectedAction, allowedHostnames } = options;
    if (!token || token.length > MAX_TOKEN_LENGTH) return { outcome: 'fail', reason: 'invalid-input-response' };

    const body = new URLSearchParams({ secret, response: token });
    if (options.remoteIp && isIP(options.remoteIp)) body.set('remoteip', options.remoteIp);
    if (options.idempotencyKey) body.set('idempotency_key', options.idempotencyKey);

    let answer: SiteverifyAnswer;
    try {
        const response = await (options.fetchImpl ?? fetch)(TURNSTILE_SITEVERIFY_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body,
            signal: AbortSignal.timeout(options.timeoutMs ?? TURNSTILE_VERIFY_TIMEOUT_MS),
            cache: 'no-store',
        });
        if (!response.ok) return { outcome: 'unavailable', reason: `http-${response.status}` };
        answer = (await response.json()) as SiteverifyAnswer;
    } catch (error) {
        // By name, not instanceof: DOMException / SyntaxError may come from another realm.
        const name = error && typeof error === 'object' && 'name' in error ? String(error.name) : 'unknown';
        const reason = name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : name === 'SyntaxError' ? 'malformed-answer' : 'network';
        return { outcome: 'unavailable', reason };
    }

    if (!answer || typeof answer !== 'object') return { outcome: 'unavailable', reason: 'malformed-answer' };
    if (answer.success !== true) {
        const codes = Array.isArray(answer['error-codes'])
            ? answer['error-codes'].filter((code): code is string => typeof code === 'string')
            : [];
        // An empty list or a token code is the visitor's failure; a secret/request/internal code is ours.
        if (codes.length === 0 || codes.some((code) => TOKEN_ERROR_CODES.has(code))) {
            return { outcome: 'fail', reason: codes[0] ?? 'rejected' };
        }
        return { outcome: 'unavailable', reason: codes.join(',') };
    }
    if (TEST_SECRETS.has(secret)) return { outcome: 'pass' };

    const hostname = typeof answer.hostname === 'string' ? answer.hostname.toLowerCase() : '';
    if (!allowedHostnames.includes(hostname)) return { outcome: 'fail', reason: 'hostname-mismatch' };
    if (answer.action !== expectedAction) return { outcome: 'fail', reason: 'action-mismatch' };
    return { outcome: 'pass' };
}

function hostnameOf(value: string | null | undefined): string | null {
    if (!value) return null;
    try {
        return new URL(value.includes('://') ? value : `https://${value}`).hostname.toLowerCase() || null;
    } catch {
        return null;
    }
}

/** The hosts a widget token may come from: the public site and the host this request was sent to. */
export function getTurnstileAllowedHostnames(req: Request): string[] {
    const hosts = [
        getPublicSiteHost(),
        req.headers.get('x-forwarded-host')?.split(',')[0]?.trim(),
        req.headers.get('host'),
        req.url,
    ].map((value) => hostnameOf(value)).filter((value): value is string => Boolean(value));
    return Array.from(new Set(hosts));
}

/**
 * A stable Cloudflare idempotency key for one (booking request, token) pair, in UUID form: a retry of
 * the same request with the same token reuses it, a new token after a failure gets a fresh one.
 */
export function turnstileIdempotencyKey(requestId: string, token: string): string {
    const hex = createHash('sha256').update(`${requestId}:${token}`).digest('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
