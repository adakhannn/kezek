/**
 * Server-side checks for images stored in the public `avatars` bucket (staff photos, salon logos):
 * the type comes from the file's first bytes, never from the browser's Content-Type or the file name
 * (no SVG, HTML or anything else renamed to .png), and the pixel size is read from the header so a
 * small file cannot unpack into a huge bitmap in a viewer. Security package 3B.
 */

/** One image, at most 5 MB (the staff photo and salon logo limit). */
export const IMAGE_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
/** Longest side in pixels: above any phone camera (50 MP is about 8160 × 6120). */
export const IMAGE_UPLOAD_MAX_SIDE = 10_000;
/** Total pixels: 60 MP. */
export const IMAGE_UPLOAD_MAX_PIXELS = 60_000_000;

/** JPEG, PNG or WebP; the stored extension comes from the detected type. */
export const IMAGE_UPLOAD_TYPES = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
} as const;

export type ImageUploadType = keyof typeof IMAGE_UPLOAD_TYPES;

export type ImageDimensions = { width: number; height: number };

export type ImageCheck =
    | { ok: true; type: ImageUploadType; extension: string; dimensions: ImageDimensions }
    | { ok: false; reason: 'missing' | 'too_large' | 'type' | 'dimensions' };

function ascii(bytes: Uint8Array, from: number, to: number): string {
    return String.fromCharCode(...bytes.subarray(from, to));
}

/** The image type the bytes really are, or null for anything else (SVG, GIF, HTML, a truncated file). */
export function sniffImageType(bytes: Uint8Array): ImageUploadType | null {
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(bytes, 1, 4) === 'PNG'
        && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png';
    if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp';
    return null;
}

function u16be(b: Uint8Array, i: number) { return (b[i] << 8) | b[i + 1]; }
function u32be(b: Uint8Array, i: number) { return ((b[i] << 24) >>> 0) + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]); }
function u24le(b: Uint8Array, i: number) { return b[i] | (b[i + 1] << 8) | (b[i + 2] << 16); }

function jpegDimensions(b: Uint8Array): ImageDimensions | null {
    let i = 2;
    while (i + 3 < b.length) {
        if (b[i] !== 0xff) return null;
        // Fill bytes before a marker.
        while (i < b.length && b[i] === 0xff) i++;
        if (i >= b.length) return null;
        const marker = b[i++];
        // Standalone markers carry no length.
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
        if (marker === 0xd9 || marker === 0xda) return null; // end of image / scan before a frame header
        if (i + 1 >= b.length) return null;
        const length = u16be(b, i);
        if (length < 2) return null;
        const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
        if (isFrame) {
            if (i + 6 >= b.length) return null;
            return { height: u16be(b, i + 3), width: u16be(b, i + 5) };
        }
        i += length;
    }
    return null;
}

function pngDimensions(b: Uint8Array): ImageDimensions | null {
    if (b.length < 24 || ascii(b, 12, 16) !== 'IHDR') return null;
    return { width: u32be(b, 16), height: u32be(b, 20) };
}

function webpDimensions(b: Uint8Array): ImageDimensions | null {
    if (b.length < 30) return null;
    const chunk = ascii(b, 12, 16);
    if (chunk === 'VP8 ') {
        // Key frame start code 9d 01 2a, then 14-bit width and height.
        if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
        return { width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff };
    }
    if (chunk === 'VP8L') {
        if (b[20] !== 0x2f) return null;
        const b0 = b[21], b1 = b[22], b2 = b[23], b3 = b[24];
        return { width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) };
    }
    if (chunk === 'VP8X') return { width: 1 + u24le(b, 24), height: 1 + u24le(b, 27) };
    return null;
}

/** Width and height from the image header, or null when the header cannot be read. */
export function readImageDimensions(bytes: Uint8Array, type: ImageUploadType): ImageDimensions | null {
    switch (type) {
        case 'image/jpeg': return jpegDimensions(bytes);
        case 'image/png': return pngDimensions(bytes);
        case 'image/webp': return webpDimensions(bytes);
    }
}

/** Size, real type and pixel bounds of an uploaded image (`bytes` is the whole file). */
export function checkImageUpload(bytes: Uint8Array | null | undefined): ImageCheck {
    if (!bytes || bytes.length === 0) return { ok: false, reason: 'missing' };
    if (bytes.length > IMAGE_UPLOAD_MAX_BYTES) return { ok: false, reason: 'too_large' };
    const type = sniffImageType(bytes);
    if (!type) return { ok: false, reason: 'type' };
    const dimensions = readImageDimensions(bytes, type);
    // A header we cannot read is not an image we store.
    if (!dimensions || dimensions.width < 1 || dimensions.height < 1) return { ok: false, reason: 'type' };
    if (dimensions.width > IMAGE_UPLOAD_MAX_SIDE || dimensions.height > IMAGE_UPLOAD_MAX_SIDE
        || dimensions.width * dimensions.height > IMAGE_UPLOAD_MAX_PIXELS) {
        return { ok: false, reason: 'dimensions' };
    }
    return { ok: true, type, extension: IMAGE_UPLOAD_TYPES[type], dimensions };
}
