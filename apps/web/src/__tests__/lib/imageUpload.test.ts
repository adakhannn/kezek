import { checkImageUpload, IMAGE_UPLOAD_MAX_BYTES, readImageDimensions, sniffImageType } from '@/lib/imageUpload';

import { jpegBytes, pngBytes, SVG_BYTES, webpBytes } from '../fixtures/imageBytes';

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

describe('imageUpload (security package 3B)', () => {
    test('detects JPEG, PNG and WebP by their bytes and nothing else', () => {
        expect(sniffImageType(jpegBytes())).toBe('image/jpeg');
        expect(sniffImageType(pngBytes())).toBe('image/png');
        expect(sniffImageType(webpBytes())).toBe('image/webp');
        expect(sniffImageType(SVG_BYTES)).toBeNull();
        expect(sniffImageType(Uint8Array.from(ascii('GIF89a')))).toBeNull();
        expect(sniffImageType(Uint8Array.from(ascii('<!doctype html>')))).toBeNull();
        expect(sniffImageType(new Uint8Array())).toBeNull();
    });

    test('reads the pixel size of each format', () => {
        expect(readImageDimensions(jpegBytes(640, 480), 'image/jpeg')).toEqual({ width: 640, height: 480 });
        expect(readImageDimensions(pngBytes(1200, 800), 'image/png')).toEqual({ width: 1200, height: 800 });
        expect(readImageDimensions(webpBytes(4000, 3000), 'image/webp')).toEqual({ width: 4000, height: 3000 });
    });

    test('reads lossy (VP8) and lossless (VP8L) WebP headers', () => {
        const vp8 = Uint8Array.from([
            ...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP'), ...ascii('VP8 '), 0, 0, 0, 0,
            0, 0, 0, 0x9d, 0x01, 0x2a, 0x80, 0x02, 0xe0, 0x01, // 640 x 480
        ]);
        expect(readImageDimensions(vp8, 'image/webp')).toEqual({ width: 640, height: 480 });
        // VP8L: width-1 and height-1 in 14 bits each after the 0x2f signature: 100 x 50.
        const w = 99, h = 49;
        const bits = w | (h << 14);
        const vp8l = Uint8Array.from([
            ...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP'), ...ascii('VP8L'), 0, 0, 0, 0,
            0x2f, bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >> 24) & 0xff, 0, 0, 0, 0, 0,
        ]);
        expect(readImageDimensions(vp8l, 'image/webp')).toEqual({ width: 100, height: 50 });
    });

    test('skips JPEG segments (EXIF) and fill bytes before the frame header', () => {
        const exif = [0xff, 0xe1, 0x00, 0x08, ...ascii('Exif'), 0, 0];
        const base = jpegBytes(320, 200);
        const bytes = Uint8Array.from([...base.slice(0, 2), ...exif, 0xff, ...base.slice(2)]);
        expect(readImageDimensions(bytes, 'image/jpeg')).toEqual({ width: 320, height: 200 });
    });

    test('accepts an ordinary photo', () => {
        expect(checkImageUpload(jpegBytes(4032, 3024))).toEqual({
            ok: true, type: 'image/jpeg', extension: 'jpg', dimensions: { width: 4032, height: 3024 },
        });
    });

    test.each([
        ['nothing', new Uint8Array(), 'missing'],
        ['an SVG', SVG_BYTES, 'type'],
        ['a PNG without its header', pngBytes().slice(0, 10), 'type'],
        ['a JPEG without a frame header', Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]), 'type'],
        ['a zero-width PNG', pngBytes(0, 10), 'type'],
        ['a 10001 px wide PNG', pngBytes(10_001, 10), 'dimensions'],
        ['a 9000 x 9000 WebP (81 MP)', webpBytes(9000, 9000), 'dimensions'],
    ])('refuses %s', (_name, bytes, reason) => {
        expect(checkImageUpload(bytes)).toEqual({ ok: false, reason });
    });

    test('refuses more than 5 MB', () => {
        const big = new Uint8Array(IMAGE_UPLOAD_MAX_BYTES + 1);
        big.set(pngBytes());
        expect(checkImageUpload(big)).toEqual({ ok: false, reason: 'too_large' });
    });
});
