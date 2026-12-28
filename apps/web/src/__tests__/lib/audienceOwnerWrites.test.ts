/**
 * «Для кого» on the owner's side (docs/AUDIENCE_SPLIT.md): the salon setting, the service create (every
 * branch copy) and the group update (update_service_group p_audience).
 */
import { updateBusinessContactSettings } from '@/lib/businessContactSettingsService';
import { createServiceRouteEntry } from '@/lib/serviceCreateRouteService';
import { runServiceUpdateFlow } from '@/lib/serviceUpdateRouteService';
import { businessSettingsPatchSchema, businessUpdateSchema } from '@/lib/validation/businessUpdateSchemas';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn() }));

const serviceBody = { name_ru: 'Борода', duration_min: 30, price_from: 400, price_to: 400, branch_ids: ['b1', 'b2'] };

function createAdmin() {
    const branches = {
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        in: jest.fn().mockResolvedValue({ data: [{ id: 'b1' }, { id: 'b2' }], error: null }),
    };
    const services = {
        insert: jest.fn().mockReturnThis(),
        select: jest.fn().mockResolvedValue({ data: [{ id: 's1', branch_id: 'b1' }, { id: 's2', branch_id: 'b2' }], error: null }),
    };
    const from = jest.fn((table: string) => (table === 'branches' ? branches : services));
    return { admin: { from } as never, from, services };
}

describe('salon audience setting', () => {
    test('the settings and admin schemas accept women, men and all only', () => {
        for (const audience of ['women', 'men', 'all']) {
            expect(businessSettingsPatchSchema.safeParse({ audience }).success).toBe(true);
            expect(businessUpdateSchema.safeParse({ audience }).success).toBe(true);
        }
        for (const audience of ['kids', null, 1]) {
            expect(businessSettingsPatchSchema.safeParse({ audience }).success).toBe(false);
            expect(businessUpdateSchema.safeParse({ audience }).success).toBe(false);
        }
    });

    test('the settings service saves only the audience when only it is sent', async () => {
        const query = {
            update: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(),
            maybeSingle: jest.fn().mockResolvedValue({ data: { audience: 'men' }, error: null }),
        };
        const admin = { from: jest.fn().mockReturnValue(query) };

        expect(await updateBusinessContactSettings({ admin, bizId: 'biz-1', input: { audience: 'men' } })).toMatchObject({ ok: true, data: { audience: 'men' } });
        expect(query.update).toHaveBeenCalledWith({ audience: 'men' });
        expect(query.select.mock.calls[0][0]).toContain('audience');
    });
});

test('the admin schema: a business in the catalogue or only by its link, a yes or a no', () => {
    for (const in_catalog of [true, false]) expect(businessUpdateSchema.safeParse({ in_catalog })).toMatchObject({ success: true, data: { in_catalog } });
    for (const in_catalog of [null, 'false', 0]) expect(businessUpdateSchema.safeParse({ in_catalog }).success).toBe(false);
    // Not the owner's setting: an owner who could switch it would also switch it back after us.
    expect(businessSettingsPatchSchema.safeParse({ in_catalog: false }).success).toBe(false);
});

describe('service create', () => {
    test('writes the audience into every branch copy', async () => {
        const { admin, services } = createAdmin();

        expect(await createServiceRouteEntry({ admin, bizId: 'biz-1', body: { ...serviceBody, audience: 'men' } })).toMatchObject({ ok: true });
        const rows = services.insert.mock.calls[0][0] as Array<{ audience: string; branch_id: string }>;
        expect(rows.map((row) => [row.branch_id, row.audience])).toEqual([['b1', 'men'], ['b2', 'men']]);
    });

    test('defaults to all', async () => {
        const { admin, services } = createAdmin();

        await createServiceRouteEntry({ admin, bizId: 'biz-1', body: serviceBody });
        expect((services.insert.mock.calls[0][0] as Array<{ audience: string }>).every((row) => row.audience === 'all')).toBe(true);
    });

    test('refuses an unknown audience before any read', async () => {
        const { admin, from } = createAdmin();

        expect(await createServiceRouteEntry({ admin, bizId: 'biz-1', body: { ...serviceBody, audience: 'kids' as never } }))
            .toMatchObject({ ok: false, error: 'invalid_audience', status: 400 });
        expect(from).not.toHaveBeenCalled();
    });
});

describe('service group update', () => {
    const body = { ...serviceBody, active: true };
    const adminWith = () => ({ rpc: jest.fn().mockResolvedValue({ data: {}, error: null }) });

    test('passes p_audience to update_service_group', async () => {
        const admin = adminWith();

        expect(await runServiceUpdateFlow({ admin: admin as never, bizId: 'biz-1', serviceId: 's1', body: { ...body, audience: 'women' } })).toEqual({ ok: true });
        expect(admin.rpc).toHaveBeenCalledWith('update_service_group', expect.objectContaining({ p_audience: 'women' }));
    });

    test('leaves p_audience out (keep the group\'s value) when the form does not send it', async () => {
        const admin = adminWith();

        await runServiceUpdateFlow({ admin: admin as never, bizId: 'biz-1', serviceId: 's1', body });
        expect(admin.rpc.mock.calls[0][1]).not.toHaveProperty('p_audience');
    });

    test('refuses an unknown audience before the command', async () => {
        const admin = adminWith();

        expect(await runServiceUpdateFlow({ admin: admin as never, bizId: 'biz-1', serviceId: 's1', body: { ...body, audience: 'x' as never } }))
            .toMatchObject({ ok: false, error: 'invalid_audience', status: 400 });
        expect(admin.rpc).not.toHaveBeenCalled();
    });
});
