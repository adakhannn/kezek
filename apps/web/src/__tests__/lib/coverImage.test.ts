import { COVER_MAX_SIDE, COVER_REENCODE_ABOVE_BYTES, coverTargetSize, prepareCoverFile } from '@/lib/coverImage';

const photo = (type: string, size: number, name = 'IMG_0001.HEIC.jpg') => {
    const file = new File([new Uint8Array(8)], name, { type });
    Object.defineProperty(file, 'size', { value: size });
    return file;
};

const blob = (type: string, size: number) => {
    const value = new Blob([new Uint8Array(4)], { type });
    Object.defineProperty(value, 'size', { value: size });
    return value;
};

describe('coverTargetSize', () => {
    it('keeps the aspect ratio and caps the long side', () => {
        expect(coverTargetSize(4000, 3000)).toEqual({ width: COVER_MAX_SIDE, height: 1920 });
        expect(coverTargetSize(3000, 4000)).toEqual({ width: 1920, height: COVER_MAX_SIDE });
        expect(coverTargetSize(1920, 1080)).toEqual({ width: 1920, height: 1080 });
    });
});

describe('prepareCoverFile', () => {
    it('scales a large camera photo down without cropping and re-encodes it as JPEG', async () => {
        const close = jest.fn();
        const encode = jest.fn(async () => blob('image/jpeg', 900_000));
        const result = await prepareCoverFile(photo('image/jpeg', 4_000_000), {
            decode: async () => ({ width: 4032, height: 3024, close }),
            encode,
        });

        expect(encode).toHaveBeenCalledWith(expect.anything(), COVER_MAX_SIDE, 1920, 'image/jpeg');
        expect(result.type).toBe('image/jpeg');
        expect(result.size).toBe(900_000);
        expect(result.name).toBe('IMG_0001.HEIC.jpg');
        expect(close).toHaveBeenCalled();
    });

    it('keeps WebP as WebP and PNG becomes JPEG', async () => {
        const encode = jest.fn(async (_b: unknown, _w: number, _h: number, type: string) => blob(type, 100));
        const webp = await prepareCoverFile(photo('image/webp', 3_000_000, 'a.webp'), { decode: async () => ({ width: 3000, height: 2000 }), encode });
        const png = await prepareCoverFile(photo('image/png', 3_000_000, 'a.png'), { decode: async () => ({ width: 3000, height: 2000 }), encode });

        expect(webp.type).toBe('image/webp');
        expect(png).toMatchObject({ type: 'image/jpeg', name: 'a.jpg' });
    });

    it('uploads a small photo as it is', async () => {
        const original = photo('image/jpeg', COVER_REENCODE_ABOVE_BYTES - 1);
        const encode = jest.fn();

        expect(await prepareCoverFile(original, { decode: async () => ({ width: 1920, height: 1080 }), encode })).toBe(original);
        expect(encode).not.toHaveBeenCalled();
    });

    it('keeps the original when the result is not smaller, of another type or decoding fails', async () => {
        const original = photo('image/webp', 3_000_000);
        const decode = async () => ({ width: 4000, height: 3000 });

        expect(await prepareCoverFile(original, { decode, encode: async () => blob('image/webp', 3_500_000) })).toBe(original);
        expect(await prepareCoverFile(original, { decode, encode: async () => blob('image/png', 10) })).toBe(original);
        expect(await prepareCoverFile(original, { decode, encode: async () => null })).toBe(original);
        expect(await prepareCoverFile(original, { decode: async () => { throw new Error('decode'); }, encode: async () => blob('image/webp', 10) })).toBe(original);
    });

    it('without createImageBitmap (an old browser, jsdom) the original goes to the server', async () => {
        const original = photo('image/jpeg', 4_000_000);

        expect(await prepareCoverFile(original)).toBe(original);
    });
});
