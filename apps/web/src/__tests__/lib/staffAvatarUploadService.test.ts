import { runStaffAvatarUpload, staffAvatarPath } from '@/lib/staffAvatarUploadService';

import { jpegBytes, pngBytes, SVG_BYTES, webpBytes } from '../fixtures/imageBytes';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const PUBLIC = (path: string) => `https://db.test/storage/v1/object/public/avatars/${path}`;

function file(bytes: Uint8Array, name: string, type: string, size?: number) {
    const value = new File([bytes], name, { type });
    if (size !== undefined) Object.defineProperty(value, 'size', { value: size });
    return value;
}

describe('staffAvatarUploadService', () => {
    let admin: any;
    let storageApi: any;
    let update: jest.Mock;
    let updateResult: { error: unknown };

    function withCurrentAvatar(avatarUrl: string | null) {
        update = jest.fn();
        const updateQuery: any = { eq: jest.fn() };
        update.mockReturnValue(updateQuery);
        updateQuery.eq.mockImplementationOnce(() => updateQuery).mockImplementationOnce(async () => updateResult);
        admin.from
            .mockReturnValueOnce({
                select: jest.fn().mockReturnThis(),
                eq: jest.fn().mockReturnThis(),
                single: jest.fn().mockResolvedValue({ data: { avatar_url: avatarUrl }, error: null }),
            })
            .mockReturnValueOnce({ update });
    }

    beforeEach(() => {
        jest.clearAllMocks();
        updateResult = { error: null };
        storageApi = {
            upload: jest.fn().mockResolvedValue({ data: { path: 'x' }, error: null }),
            getPublicUrl: jest.fn((path: string) => ({ data: { publicUrl: PUBLIC(path) } })),
            remove: jest.fn().mockResolvedValue({ data: null, error: null }),
        };
        admin = { from: jest.fn(), storage: { from: jest.fn().mockReturnValue(storageApi) } };
    });

    test('returns validation error when file is missing', async () => {
        const result = await runStaffAvatarUpload({ admin, staffId: 'staff-id', bizId: 'biz-id', file: null });

        expect(result).toEqual({ ok: false, status: 400, error: 'validation', message: 'Файл не предоставлен' });
    });

    test.each([
        ['an SVG (even declared as PNG)', file(SVG_BYTES, 'avatar.png', 'image/png'), 'Подойдёт фото в формате JPEG, PNG или WebP.'],
        ['an SVG declared as SVG', file(SVG_BYTES, 'avatar.svg', 'image/svg+xml'), 'Подойдёт фото в формате JPEG, PNG или WebP.'],
        ['a GIF', file(Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]), 'a.gif', 'image/gif'), 'Подойдёт фото в формате JPEG, PNG или WebP.'],
        ['a text file', file(Uint8Array.from([0x68, 0x69]), 'a.txt', 'text/plain'), 'Подойдёт фото в формате JPEG, PNG или WebP.'],
        ['more than 5 MB', file(pngBytes(), 'a.png', 'image/png', 5 * 1024 * 1024 + 1), 'Размер файла не должен превышать 5MB'],
        ['a 12000 px tall JPEG', file(jpegBytes(100, 12000), 'a.jpg', 'image/jpeg'), 'Фото слишком большое: не больше 10 000 пикселей по каждой стороне.'],
    ])('refuses %s before writing anything', async (_name, input, message) => {
        const result = await runStaffAvatarUpload({ admin, staffId: 'staff-id', bizId: 'biz-id', file: input });

        expect(result).toEqual({ ok: false, status: 400, error: 'validation', message });
        expect(storageApi.upload).not.toHaveBeenCalled();
        expect(admin.from).not.toHaveBeenCalled();
    });

    test('stores the detected type under a random server-chosen name, then removes the previous photo', async () => {
        withCurrentAvatar(PUBLIC('staff-avatars/old-avatar.jpg'));

        // A WebP the browser called "avatar.html" with a JPEG type: the bytes decide.
        const result = await runStaffAvatarUpload({
            admin, staffId: 'staff-id', bizId: 'biz-id',
            file: file(webpBytes(), 'avatar.html', 'image/jpeg'),
        });

        expect(result.ok).toBe(true);
        const [path, body, options] = storageApi.upload.mock.calls[0];
        expect(path).toMatch(/^staff-avatars\/[0-9a-f-]{36}\.webp$/);
        expect(body).toBeInstanceOf(Uint8Array);
        expect(options).toEqual({ cacheControl: '3600', upsert: false, contentType: 'image/webp' });
        expect(result.ok && result.data.url).toBe(PUBLIC(path));
        expect(update).toHaveBeenCalledWith({ avatar_url: PUBLIC(path) });
        expect(storageApi.remove).toHaveBeenCalledWith(['staff-avatars/old-avatar.jpg']);
        // The old photo goes only after the new URL is saved.
        expect(storageApi.remove.mock.invocationCallOrder[0]).toBeGreaterThan(update.mock.invocationCallOrder[0]);
    });

    test('a storage failure answers a generic message, not the storage text', async () => {
        withCurrentAvatar(null);
        storageApi.upload.mockResolvedValue({ data: null, error: { message: 'new row violates row-level security policy for table "objects"', statusCode: '403' } });

        const result = await runStaffAvatarUpload({ admin, staffId: 'staff-id', bizId: 'biz-id', file: file(pngBytes(), 'a.png', 'image/png') });

        expect(result).toEqual({ ok: false, status: 500, error: 'internal', message: 'Не удалось сохранить изменения. Попробуйте ещё раз.' });
        expect(JSON.stringify(result)).not.toContain('row-level');
        expect(storageApi.remove).not.toHaveBeenCalled();
    });

    test('a failed URL save removes the new file and keeps the previous photo', async () => {
        withCurrentAvatar(PUBLIC('staff-avatars/old-avatar.jpg'));
        updateResult = { error: { code: '57014', message: 'canceling statement due to statement timeout' } };

        const result = await runStaffAvatarUpload({ admin, staffId: 'staff-id', bizId: 'biz-id', file: file(jpegBytes(), 'a.jpg', 'image/jpeg') });

        expect(result).toMatchObject({ ok: false, status: 500, error: 'internal' });
        expect(JSON.stringify(result)).not.toContain('statement timeout');
        expect(storageApi.remove).toHaveBeenCalledTimes(1);
        expect(storageApi.remove).toHaveBeenCalledWith([storageApi.upload.mock.calls[0][0]]);
    });
});

describe('staffAvatarPath', () => {
    test.each([
        [PUBLIC('staff-avatars/a.jpg'), 'staff-avatars/a.jpg'],
        [PUBLIC('staff-avatars/a.jpg') + '?v=1', 'staff-avatars/a.jpg'],
        [PUBLIC('business-logos/biz/a.png'), null],
        [PUBLIC('staff-avatars/../business-logos/biz/a.png'), null],
        [PUBLIC('staff-avatars/nested/a.png'), null],
        ['https://elsewhere.test/a.jpg', null],
        [null, null],
    ])('%s -> %s', (url, expected) => {
        expect(staffAvatarPath(url)).toBe(expected);
    });
});
