/**
 * The salon description and photo (package 3): one rule for the settings form, the API and the
 * database checks (20261130090100_business_description_logo).
 */

/** businesses.description: plain text up to 500 characters (a database CHECK as well). */
export const BUSINESS_DESCRIPTION_MAX = 500;

/** One image, at most 5 MB, the same limit as the staff photos. */
export const BUSINESS_LOGO_MAX_BYTES = 5 * 1024 * 1024;

/** JPEG, PNG or WebP; the extension comes from the type, never from the file name. */
export const BUSINESS_LOGO_TYPES = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
} as const;

export type BusinessLogoType = keyof typeof BUSINESS_LOGO_TYPES;

/** Trimmed, with Windows line breaks unified; an empty description is NULL. */
export function normalizeBusinessDescription(value: string | null | undefined): string | null {
    const text = (value ?? '').replace(/\r\n?/g, '\n').trim();
    return text ? text : null;
}

/** Characters as PostgreSQL counts them (code points), so «😀» is one, not two. */
export function descriptionLength(value: string | null | undefined): number {
    return Array.from(normalizeBusinessDescription(value) ?? '').length;
}

export function isBusinessLogoType(type: string): type is BusinessLogoType {
    return Object.hasOwn(BUSINESS_LOGO_TYPES, type);
}

/**
 * Whether the first bytes really are the declared image type (a renamed file or a browser that
 * trusts the extension must not store anything else in the public bucket).
 */
export function logoBytesMatchType(bytes: Uint8Array, type: BusinessLogoType): boolean {
    const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
    switch (type) {
        case 'image/jpeg':
            return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
        case 'image/png':
            return bytes[0] === 0x89 && ascii(1, 4) === 'PNG' && bytes[4] === 0x0d && bytes[5] === 0x0a;
        case 'image/webp':
            return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
    }
}

/**
 * The salon cover (20261221090000_business_cover): one wide photo, 16:9 recommended, stored uncropped
 * (clients show it with object-fit: cover around the centre). Same types and size as the logo; at
 * least 640 × 360 so a card header is not blurry.
 */
export const BUSINESS_COVER_MAX_BYTES = 5 * 1024 * 1024;
export const BUSINESS_COVER_MIN_WIDTH = 640;
export const BUSINESS_COVER_MIN_HEIGHT = 360;
export const BUSINESS_COVER_BUCKET = 'business-covers';

/** The storage path of a cover of this business inside the business-covers bucket, or null for any other URL. */
export function businessCoverPath(url: string | null | undefined, bizId: string): string | null {
    if (!url) return null;
    const marker = `/object/public/${BUSINESS_COVER_BUCKET}/`;
    const at = url.indexOf(marker);
    if (at < 0) return null;
    const path = decodeURIComponent(url.slice(at + marker.length).split('?')[0]);
    return path.startsWith(`${bizId}/`) && !path.includes('..') ? path : null;
}

/** The storage path of a logo of this business inside the avatars bucket, or null for any other URL. */
export function businessLogoPath(url: string | null | undefined, bizId: string): string | null {
    if (!url) return null;
    const marker = '/object/public/avatars/';
    const at = url.indexOf(marker);
    if (at < 0) return null;
    const path = decodeURIComponent(url.slice(at + marker.length).split('?')[0]);
    return path.startsWith(`business-logos/${bizId}/`) && !path.includes('..') ? path : null;
}
