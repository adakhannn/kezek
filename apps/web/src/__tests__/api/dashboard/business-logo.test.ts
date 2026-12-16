/**
 * @jest-environment node
 */
import { DELETE, POST } from '@/app/api/dashboard/business-logo/route';
import { removeBusinessLogo, uploadBusinessLogo } from '@/lib/businessLogoService';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn(() => ({ admin: true })) }));
jest.mock('@/lib/staffApplicationApprovalService', () => ({ isBusinessOwner: jest.fn() }));
jest.mock('@/lib/businessLogoService', () => ({ uploadBusinessLogo: jest.fn(), removeBusinessLogo: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({
    RateLimitConfigs: { normal: {}, authenticatedIngress: {} },
    checkVerifiedPrincipalRateLimit: jest.fn(async () => ({ success: true, limit: 10, remaining: 9, reset: 0 })),
    rateLimitDeniedResponse: jest.fn(() => new Response(JSON.stringify({ ok: false, error: 'rate_limit_exceeded' }), { status: 429 })),
    withRateLimit: (_req: Request, _config: unknown, handler: () => Promise<Response>) => handler(),
}));

const { getBizContextForManagers } = jest.requireMock('@/lib/authBiz');
const { isBusinessOwner } = jest.requireMock('@/lib/staffApplicationApprovalService');

function context(isSuper = false) {
    getBizContextForManagers.mockResolvedValue({
        supabase: { rpc: jest.fn().mockResolvedValue({ data: isSuper, error: null }) },
        userId: 'user-1',
        bizId: 'biz-1',
    });
}

function upload() {
    const form = new FormData();
    form.append('file', new File([Uint8Array.from([0x89, 0x50, 0x4e, 0x47])], 'logo.png', { type: 'image/png' }));
    return new Request('http://localhost/api/dashboard/business-logo', { method: 'POST', body: form });
}

describe('/api/dashboard/business-logo', () => {
    beforeEach(() => jest.clearAllMocks());

    it('refuses a page opened for another business before anything is read or written', async () => {
        context();
        isBusinessOwner.mockResolvedValue(false);
        const headers = { 'x-kezek-biz-id': '22222222-2222-4222-8222-222222222222' };
        for (const [handler, method] of [[POST, 'POST'], [DELETE, 'DELETE']] as const) {
            const response = await handler(new Request('http://localhost/api/dashboard/business-logo', { method, headers }));
            expect(response.status).toBe(409);
            expect((await response.json()).error).toBe('business_mismatch');
        }
        expect(uploadBusinessLogo).not.toHaveBeenCalled();
        expect(removeBusinessLogo).not.toHaveBeenCalled();
    });

    it('lets the owner upload the photo of the current business', async () => {
        context();
        isBusinessOwner.mockResolvedValue(true);
        (uploadBusinessLogo as jest.Mock).mockResolvedValue({ ok: true, data: { logo_url: 'https://db.test/logo.png' } });

        const response = await POST(upload());

        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ ok: true, data: { logo_url: 'https://db.test/logo.png' } });
        const call = (uploadBusinessLogo as jest.Mock).mock.calls[0][0];
        expect(call.bizId).toBe('biz-1');
        expect(call.file).toBeInstanceOf(File);
    });

    it('refuses a manager who is not the owner', async () => {
        context();
        isBusinessOwner.mockResolvedValue(false);

        const response = await POST(upload());

        expect(response.status).toBe(403);
        expect(uploadBusinessLogo).not.toHaveBeenCalled();
    });

    it('passes the validation answer through', async () => {
        context();
        isBusinessOwner.mockResolvedValue(true);
        (uploadBusinessLogo as jest.Mock).mockResolvedValue({ ok: false, status: 400, error: 'validation', message: 'Фото должно быть не больше 5 МБ' });

        const response = await POST(upload());

        expect(response.status).toBe(400);
        expect((await response.json()).ok).toBe(false);
    });

    it('a request without a form is a missing file, not a crash', async () => {
        context(true);
        isBusinessOwner.mockResolvedValue(false);
        (uploadBusinessLogo as jest.Mock).mockResolvedValue({ ok: false, status: 400, error: 'validation', message: 'Выберите фото или логотип' });

        const response = await POST(new Request('http://localhost/api/dashboard/business-logo', { method: 'POST', body: 'x' }));

        expect(response.status).toBe(400);
        expect((uploadBusinessLogo as jest.Mock).mock.calls[0][0].file).toBeNull();
    });

    it('lets the owner remove the photo', async () => {
        context();
        isBusinessOwner.mockResolvedValue(true);
        (removeBusinessLogo as jest.Mock).mockResolvedValue({ ok: true, data: { logo_url: null } });

        const response = await DELETE(new Request('http://localhost/api/dashboard/business-logo', { method: 'DELETE' }));

        expect(response.status).toBe(200);
        expect(removeBusinessLogo).toHaveBeenCalledWith({ admin: { admin: true }, bizId: 'biz-1' });
    });
});
