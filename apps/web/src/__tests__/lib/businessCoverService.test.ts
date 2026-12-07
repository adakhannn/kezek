import { removeBusinessCover, uploadBusinessCover } from '@/lib/businessCoverService';
import { BUSINESS_COVER_MAX_BYTES, businessCoverPath } from '@/lib/businessProfile';

import { jpegBytes, pngBytes, SVG_BYTES, webpBytes } from '../fixtures/imageBytes';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const BIZ = 'biz-1';
const PUBLIC = (path: string) => `https://db.test/storage/v1/object/public/business-covers/${path}`;
const WIDE_PNG = pngBytes(1600, 900);
const WIDE_JPEG = jpegBytes(1920, 1080);
const WIDE_WEBP = webpBytes(1280, 720);

function fakeAdmin({ current = null as string | null, uploadError = null as unknown, updateError = null as unknown, readError = null as unknown, missing = false } = {}) {
    const bucket = {
        upload: jest.fn().mockResolvedValue({ error: uploadError }),
        remove: jest.fn().mockResolvedValue({ error: null }),
        getPublicUrl: jest.fn((path: string) => ({ data: { publicUrl: PUBLIC(path) } })),
    };
    const update = jest.fn(() => ({ eq: jest.fn().mockResolvedValue({ error: updateError }) }));
    const from = jest.fn(() => ({
        select: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: missing ? null : { cover_url: current }, error: readError }) }) }),
        update,
    }));
    const storageFrom = jest.fn(() => bucket);
    return { admin: { from, storage: { from: storageFrom } } as never, bucket, update, storageFrom };
}

const file = (bytes: Uint8Array, type: string, size?: number) => {
    const value = new File([bytes], 'cover.anything', { type });
    if (size !== undefined) Object.defineProperty(value, 'size', { value: size });
    return value;
};

describe('cover rules', () => {
    it('removes only the files of this business in the covers bucket', () => {
        expect(businessCoverPath(PUBLIC(`${BIZ}/1.jpg`), BIZ)).toBe(`${BIZ}/1.jpg`);
        expect(businessCoverPath(`${PUBLIC(`${BIZ}/1.jpg`)}?v=2`, BIZ)).toBe(`${BIZ}/1.jpg`);
        expect(businessCoverPath(PUBLIC('other/1.jpg'), BIZ)).toBeNull();
        expect(businessCoverPath(PUBLIC(`${BIZ}/../other/1.jpg`), BIZ)).toBeNull();
        expect(businessCoverPath(`https://db.test/storage/v1/object/public/avatars/${BIZ}/1.jpg`, BIZ)).toBeNull();
        expect(businessCoverPath('https://elsewhere.example/cover.jpg', BIZ)).toBeNull();
        expect(businessCoverPath(null, BIZ)).toBeNull();
    });
});

describe('uploadBusinessCover', () => {
    it.each([
        ['no file', null, 'Выберите фото для обложки'],
        ['an empty file', file(new Uint8Array(), 'image/jpeg'), 'Выберите фото для обложки'],
        ['a GIF', file(WIDE_PNG, 'image/gif'), 'Подойдёт фото в формате JPEG, PNG или WebP'],
        ['a renamed file', file(WIDE_JPEG, 'image/png'), 'Подойдёт фото в формате JPEG, PNG или WebP'],
        ['more than 5 MB', file(WIDE_PNG, 'image/png', BUSINESS_COVER_MAX_BYTES + 1), 'Фото должно быть не больше 5 МБ'],
        ['an SVG declared as PNG', file(SVG_BYTES, 'image/png'), 'Подойдёт фото в формате JPEG, PNG или WebP'],
        ['a 20000 px wide PNG', file(pngBytes(20000, 100), 'image/png'), 'Фото слишком большое: не больше 10 000 пикселей по каждой стороне.'],
        ['a 64 px logo', file(pngBytes(64, 64), 'image/png'), 'Обложка слишком маленькая: нужно хотя бы 640 × 360 пикселей'],
        ['a 1000 × 300 strip', file(jpegBytes(1000, 300), 'image/jpeg'), 'Обложка слишком маленькая: нужно хотя бы 640 × 360 пикселей'],
    ])('refuses %s before writing anything', async (_name, input, message) => {
        const fake = fakeAdmin();

        expect(await uploadBusinessCover({ admin: fake.admin, bizId: BIZ, file: input })).toEqual({ ok: false, status: 400, error: 'validation', message });
        expect(fake.bucket.upload).not.toHaveBeenCalled();
        expect(fake.update).not.toHaveBeenCalled();
    });

    it('accepts a portrait photo of enough pixels (it is shown cropped around the centre)', async () => {
        const fake = fakeAdmin();

        const result = await uploadBusinessCover({ admin: fake.admin, bizId: BIZ, file: file(jpegBytes(1080, 1920), 'image/jpeg') });

        expect(result.ok).toBe(true);
    });

    it('stores the image uncropped under the business in the covers bucket, saves its URL and removes the previous file', async () => {
        const fake = fakeAdmin({ current: PUBLIC(`${BIZ}/old.jpg`) });

        const result = await uploadBusinessCover({ admin: fake.admin, bizId: BIZ, file: file(WIDE_PNG, 'image/png') });

        expect(result.ok).toBe(true);
        expect(fake.storageFrom).toHaveBeenCalledWith('business-covers');
        const [path, bytes, options] = fake.bucket.upload.mock.calls[0];
        expect(path).toMatch(new RegExp(`^${BIZ}/\\d+-[0-9a-f]{8}\\.png$`));
        expect(bytes).toEqual(WIDE_PNG);
        expect(options).toMatchObject({ contentType: 'image/png', upsert: false });
        expect(result.ok && result.data.cover_url).toBe(PUBLIC(path));
        expect(fake.update).toHaveBeenCalledWith({ cover_url: PUBLIC(path) });
        expect(fake.bucket.remove).toHaveBeenCalledWith([`${BIZ}/old.jpg`]);
    });

    it('never removes a file that is not a cover of this business', async () => {
        const fake = fakeAdmin({ current: 'https://db.test/storage/v1/object/public/avatars/business-logos/biz-1/logo.png' });

        await uploadBusinessCover({ admin: fake.admin, bizId: BIZ, file: file(WIDE_WEBP, 'image/webp') });

        expect(fake.bucket.remove).not.toHaveBeenCalled();
    });

    it('does not leave an unreferenced file when the URL cannot be saved', async () => {
        const fake = fakeAdmin({ updateError: { message: 'db down' } });

        const result = await uploadBusinessCover({ admin: fake.admin, bizId: BIZ, file: file(WIDE_JPEG, 'image/jpeg') });

        expect(result).toMatchObject({ ok: false, status: 500, error: 'internal' });
        expect(JSON.stringify(result)).not.toContain('db down');
        expect(fake.bucket.remove).toHaveBeenCalledWith([fake.bucket.upload.mock.calls[0][0]]);
    });

    it('answers a safe message when the storage refuses', async () => {
        const fake = fakeAdmin({ uploadError: { message: 'bucket secret' } });

        const result = await uploadBusinessCover({ admin: fake.admin, bizId: BIZ, file: file(WIDE_WEBP, 'image/webp') });

        expect(result).toEqual({ ok: false, status: 500, error: 'internal', message: 'Не удалось сохранить обложку. Попробуйте ещё раз.' });
        expect(fake.update).not.toHaveBeenCalled();
    });

    it('answers 404 for a business that does not exist and a safe 500 when the read fails', async () => {
        expect(await uploadBusinessCover({ admin: fakeAdmin({ missing: true }).admin, bizId: BIZ, file: file(WIDE_JPEG, 'image/jpeg') }))
            .toMatchObject({ ok: false, status: 404 });
        const failed = await uploadBusinessCover({ admin: fakeAdmin({ readError: { message: 'secret' } }).admin, bizId: BIZ, file: file(WIDE_JPEG, 'image/jpeg') });
        expect(failed).toMatchObject({ ok: false, status: 500 });
        expect(JSON.stringify(failed)).not.toContain('secret');
    });
});

describe('removeBusinessCover', () => {
    it('clears the URL and removes the file', async () => {
        const fake = fakeAdmin({ current: PUBLIC(`${BIZ}/1.jpg`) });

        expect(await removeBusinessCover({ admin: fake.admin, bizId: BIZ })).toEqual({ ok: true, data: { cover_url: null } });
        expect(fake.update).toHaveBeenCalledWith({ cover_url: null });
        expect(fake.bucket.remove).toHaveBeenCalledWith([`${BIZ}/1.jpg`]);
    });

    it('does nothing without a cover', async () => {
        const fake = fakeAdmin();

        expect(await removeBusinessCover({ admin: fake.admin, bizId: BIZ })).toEqual({ ok: true, data: { cover_url: null } });
        expect(fake.update).not.toHaveBeenCalled();
        expect(fake.bucket.remove).not.toHaveBeenCalled();
    });
});
