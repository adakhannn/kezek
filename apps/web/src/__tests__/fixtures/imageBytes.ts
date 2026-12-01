/**
 * The smallest byte headers lib/imageUpload reads: the signature and the width/height fields. Enough for
 * the server checks (type by magic bytes, pixel bounds); not decodable pictures.
 */
const text = (value: string) => [...value].map((c) => c.charCodeAt(0));
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const le24 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff];

export function pngBytes(width = 64, height = 64): Uint8Array {
    return Uint8Array.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        ...be32(13), ...text('IHDR'), ...be32(width), ...be32(height), 8, 6, 0, 0, 0,
        0, 0, 0, 0,
    ]);
}

export function jpegBytes(width = 64, height = 64): Uint8Array {
    return Uint8Array.from([
        0xff, 0xd8,
        // APP0 (JFIF), 16 bytes
        0xff, 0xe0, 0x00, 0x10, ...text('JFIF'), 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
        // SOF0: length 17, precision 8, height, width, 3 components
        0xff, 0xc0, 0x00, 0x11, 0x08, (height >> 8) & 0xff, height & 0xff, (width >> 8) & 0xff, width & 0xff,
        0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
        0xff, 0xd9,
    ]);
}

/** Extended WebP (VP8X): the canvas size is stored minus one, in 24 bits. */
export function webpBytes(width = 64, height = 64): Uint8Array {
    return Uint8Array.from([
        ...text('RIFF'), 22, 0, 0, 0, ...text('WEBP'),
        ...text('VP8X'), 10, 0, 0, 0, 0, 0, 0, 0, ...le24(width - 1), ...le24(height - 1),
    ]);
}

export const SVG_BYTES = Uint8Array.from(text('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'));
