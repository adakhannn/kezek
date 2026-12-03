import { createHash, randomBytes } from 'node:crypto';

/**
 * Review links /r/<token> (docs/REVIEW_REQUESTS.md): 32 random bytes as base64url (43 characters).
 * review_request_tokens keeps only the SHA-256 hex of the token (token_hash), and a lookup is one indexed
 * equality on the hash. The raw link is also in the prepared delivery payload while the outbox event is
 * being sent; the database redacts it there when the event ends (trigger
 * booking_notification_outbox_redact_review_links, 20261212090100).
 */
export const REVIEW_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function hashReviewToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function createReviewToken(): { token: string; hash: string } {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: hashReviewToken(token) };
}

/** The public link of a token on the site. */
export function reviewLink(origin: string, token: string): string {
    return `${origin.replace(/\/+$/, '')}/r/${token}`;
}
