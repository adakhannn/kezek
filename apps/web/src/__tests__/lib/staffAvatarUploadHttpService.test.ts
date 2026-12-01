jest.mock('@/lib/authBiz', () => ({
    getStaffContextForRequest: jest.fn(),
}));

jest.mock('@/lib/supabaseService', () => ({
    getServiceClient: jest.fn(),
}));

jest.mock('@/lib/staffAvatarUploadService', () => ({
    runStaffAvatarUpload: jest.fn(),
}));

import { getStaffContextForRequest } from '@/lib/authBiz';
import { __resetRateLimitMemoryForTests } from '@/lib/rateLimit';
import { runStaffAvatarUploadHttp } from '@/lib/staffAvatarUploadHttpService';
import { runStaffAvatarUpload } from '@/lib/staffAvatarUploadService';
import { getServiceClient } from '@/lib/supabaseService';

describe('staffAvatarUploadHttpService', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        __resetRateLimitMemoryForTests();
        (getStaffContextForRequest as jest.Mock).mockResolvedValue({ staffId: 'staff-id', bizId: 'biz-id', userId: 'user-1' });
        (getServiceClient as jest.Mock).mockReturnValue({ from: jest.fn(), storage: {} });
    });

    test('delegates upload request to avatar upload service', async () => {
        (runStaffAvatarUpload as jest.Mock).mockResolvedValue({
            ok: true,
            data: { url: 'https://cdn/avatar.jpg' },
        });

        const formData = new FormData();
        formData.set('file', new File(['abc'], 'avatar.jpg', { type: 'image/jpeg' }));
        const response = await runStaffAvatarUploadHttp(
            new Request('http://localhost/api/staff/avatar/upload', {
                method: 'POST',
                body: formData,
            }),
        );
        const body = await response.json();

        expect(runStaffAvatarUpload).toHaveBeenCalledWith({
            admin: expect.any(Object),
            staffId: 'staff-id',
            bizId: 'biz-id',
            file: expect.any(File),
        });
        expect(response.status).toBe(200);
        expect(body.data.url).toBe('https://cdn/avatar.jpg');
        // Cookie or mobile Bearer: the staff context is resolved from the request itself.
        expect(getStaffContextForRequest).toHaveBeenCalledWith(expect.any(Request), 'StaffAvatarUpload');
    });

    test('limits uploads per signed-in user before reading the file', async () => {
        (runStaffAvatarUpload as jest.Mock).mockResolvedValue({ ok: true, data: { url: 'https://cdn/avatar.jpg' } });
        const send = () => {
            const formData = new FormData();
            formData.set('file', new File(['abc'], 'avatar.jpg', { type: 'image/jpeg' }));
            return runStaffAvatarUploadHttp(new Request('http://localhost/api/staff/avatar/upload', { method: 'POST', body: formData }));
        };

        for (let i = 0; i < 10; i++) expect((await send()).status).toBe(200);
        const denied = await send();

        expect(denied.status).toBe(429);
        expect(runStaffAvatarUpload).toHaveBeenCalledTimes(10);

        // Another user behind the same address keeps an own budget.
        (getStaffContextForRequest as jest.Mock).mockResolvedValue({ staffId: 'staff-2', bizId: 'biz-id', userId: 'user-2' });
        expect((await send()).status).toBe(200);
    });
});
