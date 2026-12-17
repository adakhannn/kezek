import 'server-only';

import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';

import type { NextResponse } from 'next/server';

/**
 * The laptop's own secret (docs/RECEPTION_DESK.md). It is not a session of an account: a random key in a cookie that the browser sends to
 * /api/reception only, and only its sha256 is in the database. Nothing but the files of this folder reads the cookie.
 */
export const DEVICE_COOKIE = '__Secure-kezek-desk';
export const CLAIM_COOKIE = '__Secure-kezek-desk-claim';
const COOKIE = { httpOnly: true, secure: true, sameSite: 'strict', path: '/api/reception' } as const;
const DEVICE_AGE = 90 * 24 * 60 * 60;
const CLAIM_AGE = 20 * 60;
const KEY = /^[A-Za-z0-9_-]{43}$/;

/** Without 0/O, 1/I/L, 2/Z, 5/S, 8/B: it is read from one screen and typed on another. 25 in the power of 8 codes, for 10 minutes. */
const ALPHABET = 'ACDEFGHJKMNPQRTUVWXY34679';

export const newKey = () => randomBytes(32).toString('base64url');
export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

export const newCode = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
/** What the owner typed: spaces, dashes and small letters do not matter. Null: it cannot be a code. */
export function readCode(typed: string): string | null {
    const code = typed.replace(/[\s-]/g, '').toUpperCase();
    return code.length === 8 && [...code].every((letter) => ALPHABET.includes(letter)) ? code : null;
}
/** Keyed: a code is short, and a plain hash of it in a stolen database would be guessed in a second. */
export const hashCode = (code: string, secret: string) => createHmac('sha256', secret).update(`desk-code:${code}`).digest('hex');
/** The key of the laptop follows from the secret it keeps while it waits, so a repeated request after a lost answer gets the same one. */
export const keyOfClaim = (claim: string, secret: string) => createHmac('sha256', secret).update(`desk-key:${claim}`).digest('base64url');

function readCookie(req: Request, name: string): string | null {
    const parts = (req.headers.get('cookie') ?? '').split(';').map((part) => part.trim());
    const value = parts.find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
    return value && KEY.test(value) ? value : null;
}
export const readDeviceKey = (req: Request) => readCookie(req, DEVICE_COOKIE);
export const readClaim = (req: Request) => readCookie(req, CLAIM_COOKIE);

export const setDeviceKey = (response: NextResponse, key: string) => { response.cookies.set(DEVICE_COOKIE, key, { ...COOKIE, maxAge: DEVICE_AGE }); };
export const clearDeviceKey = (response: NextResponse) => { response.cookies.set(DEVICE_COOKIE, '', { ...COOKIE, maxAge: 0 }); };
export const setClaim = (response: NextResponse, claim: string) => { response.cookies.set(CLAIM_COOKIE, claim, { ...COOKIE, maxAge: CLAIM_AGE }); };
export const clearClaim = (response: NextResponse) => { response.cookies.set(CLAIM_COOKIE, '', { ...COOKIE, maxAge: 0 }); };

/**
 * A request of our own page. SameSite=Strict already keeps the cookie from another site; this is the second lock, and it also refuses another
 * subdomain. A browser always sends Origin with a POST; a GET has Sec-Fetch-Site instead, and an old browser neither.
 */
export function isOwnOrigin(req: Request): boolean {
    const origin = req.headers.get('origin');
    if (!origin) return req.method === 'GET' && ['same-origin', null].includes(req.headers.get('sec-fetch-site'));
    try {
        return new URL(origin).host === (req.headers.get('host') ?? new URL(req.url).host);
    } catch {
        return false;
    }
}
