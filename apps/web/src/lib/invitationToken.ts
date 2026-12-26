import { createHash, randomBytes } from 'node:crypto';

/**
 * One-time links of a business, for an administrator and for a master. The token lives in the link only, after «#»: it is not sent to the server
 * with the address, so it stays out of access logs and referrers. The database stores its sha256.
 */
export const newInvitationToken = () => randomBytes(32).toString('base64url');
export const hashInvitationToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const isInvitationToken = (token: string) => /^[A-Za-z0-9_-]{43}$/.test(token);
