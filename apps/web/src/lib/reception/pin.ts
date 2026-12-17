import 'server-only';

import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

/**
 * The PIN of a person at the reception desk: scrypt over HMAC(DESK_PIN_SECRET, person and PIN) with a salt of its own. Four digits are only
 * 10 000 guesses, so the hash is slow and useless without the server's secret; the number of attempts is limited in the database before any of
 * this runs (desk_pin_attempt). The PIN and the hash never go to a log or an answer.
 */
const COST = { N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const FORMAT = /^scrypt\$32768\$8\$1\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{43})$/;

export type PinOwner = { bizId: string; userId: string };

const pepper = (pin: string, owner: PinOwner, secret: string) => createHmac('sha256', secret).update(`desk-pin:${owner.bizId}:${owner.userId}:${pin}`).digest();
const derive = (pin: string, owner: PinOwner, secret: string, salt: Buffer) => new Promise<Buffer>((resolve, reject) => {
    scrypt(pepper(pin, owner, secret), salt, 32, COST, (error, key) => { if (error) reject(error); else resolve(key); });
});

/**
 * Which secret a PIN was made with, 48 bits of HMAC: it says whether two secrets are the same and nothing else about them. A PIN of another secret
 * cannot be compared, so the database answers «set it again» before it counts an attempt (desk_pin_attempt).
 */
export const secretLabel = (secret: string): string => createHmac('sha256', secret).update('desk-pin-secret-label').digest('hex').slice(0, 12);

export async function hashPin(pin: string, owner: PinOwner, secret: string): Promise<string> {
    const salt = randomBytes(16);
    const key = await derive(pin, owner, secret, salt);
    return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64url'), key.toString('base64url')].join('$');
}

/** False for a hash of another format too: such a PIN is set again by its person. */
export async function verifyPin(pin: string, stored: string, owner: PinOwner, secret: string): Promise<boolean> {
    const parts = FORMAT.exec(stored);
    if (!parts) return false;
    const expected = Buffer.from(parts[2], 'base64url');
    const actual = await derive(pin, owner, secret, Buffer.from(parts[1], 'base64url'));
    return expected.length === actual.length && timingSafeEqual(expected, actual);
}
