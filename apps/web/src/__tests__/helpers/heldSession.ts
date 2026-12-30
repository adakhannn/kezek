/** A session as supabase-js leaves it in the cookies of a browser; the name of the cookie is the one for the address in jest.setup.js. */
export const AUTH_COOKIE = 'sb-test-auth-token';
export const [ME, STRANGER] = [1, 2].map((n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`);

const HOUR = 60 * 60_000;
const base64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

export const tokenOf = (sub: string) => `${base64({ alg: 'HS256', typ: 'JWT' })}.${base64({ sub })}.signature`;

/** `endsIn` ms from now; negative: the session has run out. */
export function sessionOf(userId: string, { endsIn = HOUR, refreshToken = 'held' } = {}) {
    return {
        access_token: tokenOf(userId), refresh_token: refreshToken, token_type: 'bearer', expires_in: 3600,
        expires_at: Math.floor((Date.now() + endsIn) / 1000), user: { id: userId, user_metadata: { full_name: 'Айгуль' } },
    };
}

export const cookieOf = (session: unknown) => `base64-${base64(session)}`;
export const sessionIn = (cookie: string) => JSON.parse(Buffer.from(cookie.replace('base64-', ''), 'base64url').toString('utf8')) as ReturnType<typeof sessionOf>;
