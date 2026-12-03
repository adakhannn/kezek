import { createHash, randomBytes } from 'node:crypto';

/**
 * Review links /r/<token> (docs/REVIEW_REQUESTS.md): 32 random bytes as base64url (43 characters).
 * Only the SHA-256 hex of the token is stored (review_request_tokens.token_hash), so a database read
 * does not reveal working links, and a lookup is one indexed equality on the hash.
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
