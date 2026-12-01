import { updateBusinessContactSettings } from '@/lib/businessContactSettingsService';
import { removeBusinessLogo, uploadBusinessLogo } from '@/lib/businessLogoService';
import {
    BUSINESS_LOGO_MAX_BYTES,
    businessLogoPath,
    descriptionLength,
    logoBytesMatchType,
    normalizeBusinessDescription,
} from '@/lib/businessProfile';
import { businessSettingsPatchSchema } from '@/lib/validation/businessUpdateSchemas';

import { jpegBytes, pngBytes, SVG_BYTES, webpBytes } from '../fixtures/imageBytes';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const BIZ = 'biz-1';
const PNG = pngBytes();
const JPEG = jpegBytes();
const WEBP = webpBytes();
const PUBLIC = (path: string) => `https://db.test/storage/v1/object/public/avatars/${path}`;

describe('description rules', () => {
    it('trims, unifies line breaks and turns empty into null', () => {
        expect(normalizeBusinessDescription('  Барбершоп\r\nв центре  ')).toBe('Барбершоп\nв центре');
        expect(normalizeBusinessDescription('   ')).toBeNull();
        expect(normalizeBusinessDescription(null)).toBeNull();
    });

    it('counts characters as the database does', () => {
        expect(descriptionLength('😀😀')).toBe(2);
    });

    it('accepts 500 characters and refuses 501, after trimming', () => {
        expect(businessSettingsPatchSchema.safeParse({ description: `  ${'а'.repeat(500)}  ` }).success).toBe(true);
        const tooLong = businessSettingsPatchSchema.safeParse({ description: 'а'.repeat(501) });
        expect(tooLong.success).toBe(false);
        expect(tooLong.error?.issues[0].message).toBe('Описание — не больше 500 символов');
        expect(businessSettingsPatchSchema.safeParse({ description: null }).success).toBe(true);
    });

    it('the settings service saves the trimmed description and clears an empty one', async () => {
        const query = {
            update: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(),
            maybeSingle: jest.fn().mockResolvedValue({ data: { description: 'Салон' }, error: null }),
        };
        const admin = { from: jest.fn().mockReturnValue(query) };

        expect(await updateBusinessContactSettings({ admin: admin as never, bizId: BIZ, input: { description: '  Салон ' } })).toMatchObject({ ok: true });
        expect(query.update).toHaveBeenLastCalledWith({ description: 'Салон' });
        expect(query.select).toHaveBeenLastCalledWith(expect.stringContaining('description,logo_url'));

        await updateBusinessContactSettings({ admin: admin as never, bizId: BIZ, input: { description: '' } });
        expect(query.update).toHaveBeenLastCalledWith({ description: null });
    });
});

describe('logo rules', () => {
    it('checks the first bytes against the declared type', () => {
        expect(logoBytesMatchType(PNG, 'image/png')).toBe(true);
        expect(logoBytesMatchType(JPEG, 'image/jpeg')).toBe(true);
        expect(logoBytesMatchType(WEBP, 'image/webp')).toBe(true);
        expect(logoBytesMatchType(JPEG, 'image/png')).toBe(false);
        expect(logoBytesMatchType(Uint8Array.from([0x3c, 0x73, 0x76, 0x67]), 'image/webp')).toBe(false);
    });

    it('removes only the files of this business', () => {
        expect(businessLogoPath(PUBLIC(`business-logos/${BIZ}/1.png`), BIZ)).toBe(`business-logos/${BIZ}/1.png`);
        expect(businessLogoPath(PUBLIC('business-logos/other/1.png'), BIZ)).toBeNull();
        expect(businessLogoPath(PUBLIC('staff-avatars/a.png'), BIZ)).toBeNull();
        expect(businessLogoPath(PUBLIC(`business-logos/${BIZ}/../other/1.png`), BIZ)).toBeNull();
        expect(businessLogoPath('https://elsewhere.example/logo.png', BIZ)).toBeNull();
    });
});

function fakeAdmin({ current = null as string | null, uploadError = null as unknown, updateError = null as unknown } = {}) {
    const bucket = {
        upload: jest.fn().mockResolvedValue({ error: uploadError }),
        remove: jest.fn().mockResolvedValue({ error: null }),
        getPublicUrl: jest.fn((path: string) => ({ data: { publicUrl: PUBLIC(path) } })),
    };
    const update = jest.fn(() => ({ eq: jest.fn().mockResolvedValue({ error: updateError }) }));
    const from = jest.fn(() => ({
        select: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { logo_url: current }, error: null }) }) }),
        update,
    }));
    return { admin: { from, storage: { from: jest.fn(() => bucket) } } as never, bucket, update };
}

const file = (bytes: Uint8Array, type: string, size?: number) => {
    const value = new File([bytes], 'photo.anything', { type });
    if (size !== undefined) Object.defineProperty(value, 'size', { value: size });
    return value;
};

describe('uploadBusinessLogo', () => {
    it.each([
        ['no file', null, 'Выберите фото или логотип'],
        ['a GIF', file(PNG, 'image/gif'), 'Подойдёт фото в формате JPEG, PNG или WebP'],
        ['a renamed file', file(JPEG, 'image/png'), 'Подойдёт фото в формате JPEG, PNG или WebP'],
        ['more than 5 MB', file(PNG, 'image/png', BUSINESS_LOGO_MAX_BYTES + 1), 'Фото должно быть не больше 5 МБ'],
        ['an SVG declared as PNG', file(SVG_BYTES, 'image/png'), 'Подойдёт фото в формате JPEG, PNG или WebP'],
        ['a PNG with an unreadable header', file(PNG.slice(0, 12), 'image/png'), 'Подойдёт фото в формате JPEG, PNG или WebP'],
        ['a 20000 px wide PNG', file(pngBytes(20000, 100), 'image/png'), 'Фото слишком большое: не больше 10 000 пикселей по каждой стороне.'],
    ])('refuses %s before writing anything', async (_name, input, message) => {
        const fake = fakeAdmin();

        expect(await uploadBusinessLogo({ admin: fake.admin, bizId: BIZ, file: input })).toEqual({ ok: false, status: 400, error: 'validation', message });
        expect(fake.bucket.upload).not.toHaveBeenCalled();
        expect(fake.update).not.toHaveBeenCalled();
    });

    it('stores the image under the business, saves its URL and removes the previous file', async () => {
        const fake = fakeAdmin({ current: PUBLIC(`business-logos/${BIZ}/old.jpg`) });

        const result = await uploadBusinessLogo({ admin: fake.admin, bizId: BIZ, file: file(PNG, 'image/png') });

        expect(result.ok).toBe(true);
        const [path, , options] = fake.bucket.upload.mock.calls[0];
        expect(path).toMatch(new RegExp(`^business-logos/${BIZ}/\\d+-[0-9a-f]{8}\\.png$`));
        expect(options).toMatchObject({ contentType: 'image/png', upsert: false });
        expect(result.ok && result.data.logo_url).toBe(PUBLIC(path));
        expect(fake.update).toHaveBeenCalledWith({ logo_url: PUBLIC(path) });
        expect(fake.bucket.remove).toHaveBeenCalledWith([`business-logos/${BIZ}/old.jpg`]);
    });

    it('does not leave an unreferenced file when the URL cannot be saved', async () => {
        const fake = fakeAdmin({ updateError: { message: 'db down' } });

        const result = await uploadBusinessLogo({ admin: fake.admin, bizId: BIZ, file: file(JPEG, 'image/jpeg') });

        expect(result).toMatchObject({ ok: false, status: 500, error: 'internal' });
        expect(JSON.stringify(result)).not.toContain('db down');
        expect(fake.bucket.remove).toHaveBeenCalledWith([fake.bucket.upload.mock.calls[0][0]]);
    });

    it('answers a safe message when the storage refuses', async () => {
        const fake = fakeAdmin({ uploadError: { message: 'bucket secret' } });

        const result = await uploadBusinessLogo({ admin: fake.admin, bizId: BIZ, file: file(WEBP, 'image/webp') });

        expect(result).toEqual({ ok: false, status: 500, error: 'internal', message: 'Не удалось сохранить фото. Попробуйте ещё раз.' });
        expect(fake.update).not.toHaveBeenCalled();
    });
});

describe('removeBusinessLogo', () => {
    it('clears the URL and removes the file', async () => {
        const fake = fakeAdmin({ current: PUBLIC(`business-logos/${BIZ}/1.png`) });

        expect(await removeBusinessLogo({ admin: fake.admin, bizId: BIZ })).toEqual({ ok: true, data: { logo_url: null } });
        expect(fake.update).toHaveBeenCalledWith({ logo_url: null });
        expect(fake.bucket.remove).toHaveBeenCalledWith([`business-logos/${BIZ}/1.png`]);
    });

    it('does nothing without a photo', async () => {
        const fake = fakeAdmin();

        expect(await removeBusinessLogo({ admin: fake.admin, bizId: BIZ })).toEqual({ ok: true, data: { logo_url: null } });
        expect(fake.update).not.toHaveBeenCalled();
    });
});
