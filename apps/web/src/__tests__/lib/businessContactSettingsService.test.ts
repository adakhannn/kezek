import { updateBusinessContactSettings } from '@/lib/businessContactSettingsService';

describe('businessContactSettingsService', () => {
    test('updates only the provided contact and preserves all others', async () => {
        const query = {
            update: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(),
            maybeSingle: jest.fn().mockResolvedValue({ data: { contact_email: null, contact_phone: '+996555000000' }, error: null }),
        };
        const admin = { from: jest.fn().mockReturnValue(query) };
        expect(await updateBusinessContactSettings({ admin, bizId: 'biz-1', input: { contact_email: null } })).toMatchObject({ ok: true });
        expect(query.update).toHaveBeenCalledWith({ contact_email: null });
        expect(query.eq).toHaveBeenCalledWith('id', 'biz-1');
    });

    test('review requests (docs/REVIEW_REQUESTS.md): only the switch is written and read back', async () => {
        const query = {
            update: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(),
            maybeSingle: jest.fn().mockResolvedValue({ data: { review_requests_enabled: false }, error: null }),
        };
        const admin = { from: jest.fn().mockReturnValue(query) };
        expect(await updateBusinessContactSettings({ admin, bizId: 'biz-1', input: { reviewRequests: false } }))
            .toMatchObject({ ok: true, data: { review_requests_enabled: false } });
        expect(query.update).toHaveBeenCalledWith({ review_requests_enabled: false });
        expect(query.select.mock.calls[0][0]).toContain('review_requests_enabled');
        expect(await updateBusinessContactSettings({ admin, bizId: 'biz-1', input: { reviewRequests: 'no' } })).toMatchObject({ ok: false, status: 400 });
    });

    test.each([null, [], {}, 42, { contact_email: false }, { website_url: 'http://unsafe.example' }, { unknown: 'value' }])(
        'rejects invalid input before any write: %j', async (input) => {
            const admin = { from: jest.fn() };
            expect(await updateBusinessContactSettings({ admin, bizId: 'biz-1', input })).toMatchObject({ ok: false, status: 400 });
            expect(admin.from).not.toHaveBeenCalled();
        },
    );
});
