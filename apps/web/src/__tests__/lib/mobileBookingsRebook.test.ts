import { getMobileBookingDetails, listMobileBookings, toMobileRebookVisit, toRebookDto } from '@/lib/mobileBookingsService';
import type { RebookPreset, RebookVisit } from '@/lib/rebookPreset';

const NOW = new Date('2026-12-04T12:00:00Z');

function listClient(rows: unknown[]) {
    const range = jest.fn().mockResolvedValue({ data: rows, error: null });
    const secondOrder = jest.fn().mockReturnValue({ range });
    const order = jest.fn().mockReturnValue({ order: secondOrder });
    const eq = jest.fn().mockReturnValue({ order });
    const select = jest.fn().mockReturnValue({ eq });
    return { client: { from: jest.fn().mockReturnValue({ select }) } as never, select };
}

function detailsClient(row: unknown) {
    const maybeSingle = jest.fn().mockResolvedValue({ data: row, error: null });
    const eq = jest.fn().mockReturnValue({ maybeSingle });
    const select = jest.fn().mockReturnValue({ eq });
    return { client: { from: jest.fn().mockReturnValue({ select }) } as never, select };
}

const base = {
    start_at: '2026-11-20T10:00:00Z',
    end_at: '2026-11-20T11:00:00Z',
    biz_id: 'biz-1',
    branch_id: 'branch-1',
    staff_id: 'staff-1',
    service_id: 'svc-legacy',
    service: { name_ru: 'Стрижка' },
    staff: { full_name: 'Master' },
    branch: { name: 'Branch', address: null },
    business: { name: 'Salon', slug: 'salon', tz: 'Asia/Bishkek' },
};

const slots: RebookPreset = { action: 'slots', branchId: 'branch-1', staffId: 'staff-1', serviceIds: ['svc-b', 'svc-a'], webPath: '/b/salon/booking?step=5' };
const chooseStaff: RebookPreset = { action: 'choose_staff', branchId: 'branch-1', staffId: null, serviceIds: ['svc-legacy'], webPath: '/b/salon/booking?step=3' };

describe('mobile bookings: «Записаться снова» field', () => {
    test('list: one batched resolver call for the paid visits of the page; others get null', async () => {
        const { client, select } = listClient([
            {
                ...base,
                id: 'paid-complex',
                status: 'paid',
                // Out of order on purpose: the visit order is order_index.
                booking_services: [
                    { service_id: 'svc-a', order_index: 1, service: { name_ru: 'A' } },
                    { service_id: 'svc-b', order_index: 0, service: { name_ru: 'B' } },
                ],
            },
            { ...base, id: 'paid-legacy', status: 'paid', booking_services: [] },
            { ...base, id: 'confirmed', status: 'confirmed' },
            { ...base, id: 'paid-hidden', status: 'paid' },
            { ...base, id: 'paid-no-biz', status: 'paid', biz_id: null },
        ]);
        const resolveRebook = jest.fn(async (visits: RebookVisit[]) => new Map<string, RebookPreset | null>([
            ['paid-complex', slots],
            ['paid-legacy', chooseStaff],
            ['paid-hidden', null],
        ].filter(([id]) => visits.some((visit) => visit.bookingId === id)) as Array<[string, RebookPreset | null]>));

        const result = await listMobileBookings({ client, userId: 'user-1', now: NOW, resolveRebook });

        expect(String(select.mock.calls[0][0])).toMatch(/biz_id[\s\S]*branch_id[\s\S]*staff_id[\s\S]*service_id/);
        expect(resolveRebook).toHaveBeenCalledTimes(1);
        const visits = resolveRebook.mock.calls[0][0];
        expect(visits.map((visit) => visit.bookingId)).toEqual(['paid-complex', 'paid-legacy', 'paid-hidden']);
        expect(visits[0]).toMatchObject({
            business: { id: 'biz-1', slug: 'salon' },
            branch: { id: 'branch-1' },
            staff: { id: 'staff-1' },
            serviceIds: ['svc-b', 'svc-a'],
        });
        expect(visits[1].serviceIds).toEqual(['svc-legacy']);

        if (!result.ok) throw new Error('expected ok');
        const byId = new Map(result.data.map((item) => [item.id, item.rebook]));
        expect(byId.get('paid-complex')).toEqual({
            action: 'slots',
            preset: { branch_id: 'branch-1', staff_id: 'staff-1', service_ids: ['svc-b', 'svc-a'] },
        });
        expect(byId.get('paid-legacy')).toEqual({
            action: 'choose_staff',
            preset: { branch_id: 'branch-1', staff_id: null, service_ids: ['svc-legacy'] },
        });
        expect(byId.get('confirmed')).toBeNull();
        expect(byId.get('paid-hidden')).toBeNull();
        expect(byId.get('paid-no-biz')).toBeNull();
    });

    test('list: no paid visits → no catalog read; a failed read → null everywhere; no resolver → no field', async () => {
        const resolveRebook = jest.fn(async () => null);
        const onlyConfirmed = await listMobileBookings({ client: listClient([{ ...base, id: 'c', status: 'confirmed' }]).client, userId: 'u', now: NOW, resolveRebook });
        expect(resolveRebook).not.toHaveBeenCalled();
        expect(onlyConfirmed.ok && onlyConfirmed.data[0].rebook).toBeNull();

        const failed = await listMobileBookings({ client: listClient([{ ...base, id: 'p', status: 'paid' }]).client, userId: 'u', now: NOW, resolveRebook });
        expect(resolveRebook).toHaveBeenCalledTimes(1);
        expect(failed.ok && failed.data[0].rebook).toBeNull();

        const without = await listMobileBookings({ client: listClient([{ ...base, id: 'p', status: 'paid' }]).client, userId: 'u', now: NOW });
        expect(without.ok && 'rebook' in without.data[0]).toBe(false);
    });

    test('details: the client sees rebook for a paid visit; a master or manager gets null without a catalog read', async () => {
        const row = {
            ...base,
            id: 'paid-1',
            status: 'paid',
            client_id: 'user-1',
            client_name: 'Aida',
            promotion_applied: null,
            subscription_applied: null,
            service: { name_ru: 'Стрижка', duration_min: 60, price_from: 500, price_to: 500 },
            staff: { full_name: 'Master', user_id: 'master-user', is_active: true },
            business: { name: 'Salon', slug: 'salon', phones: [], tz: 'Asia/Bishkek' },
            booking_services: [{ service_id: 'svc-legacy', order_index: 0, service: { name_ru: 'Стрижка' } }],
        };
        const resolveRebook = jest.fn(async () => new Map<string, RebookPreset | null>([['paid-1', chooseStaff]]));

        const own = await getMobileBookingDetails({ client: detailsClient(row).client, userId: 'user-1', bookingId: 'paid-1', now: NOW, resolveRebook });
        expect(own.ok && own.data.rebook).toEqual({
            action: 'choose_staff',
            preset: { branch_id: 'branch-1', staff_id: null, service_ids: ['svc-legacy'] },
        });
        expect(resolveRebook).toHaveBeenCalledTimes(1);

        const master = await getMobileBookingDetails({ client: detailsClient(row).client, userId: 'master-user', bookingId: 'paid-1', now: NOW, resolveRebook });
        expect(master.ok && master.data.viewer_role).toBe('staff');
        expect(master.ok && master.data.rebook).toBeNull();
        expect(resolveRebook).toHaveBeenCalledTimes(1);

        const confirmed = await getMobileBookingDetails({ client: detailsClient({ ...row, status: 'confirmed' }).client, userId: 'user-1', bookingId: 'paid-1', now: NOW, resolveRebook });
        expect(confirmed.ok && confirmed.data.rebook).toBeNull();
        expect(resolveRebook).toHaveBeenCalledTimes(1);
    });

    test('helpers: a visit needs status paid, a business id and slug; the DTO keeps the preset only', () => {
        expect(toMobileRebookVisit({ ...base, id: 1, status: 'confirmed' })).toBeNull();
        expect(toMobileRebookVisit({ ...base, id: 1, status: 'paid', business: { name: 'S', slug: null } })).toBeNull();
        expect(toMobileRebookVisit({ ...base, id: 1, status: 'paid', service_id: null, booking_services: null })?.serviceIds).toEqual([]);
        expect(toRebookDto(undefined)).toBeNull();
        expect(toRebookDto({ action: 'business_page', branchId: null, staffId: null, serviceIds: [], webPath: '/b/salon' })).toEqual({
            action: 'business_page',
            preset: { branch_id: null, staff_id: null, service_ids: [] },
        });
    });
});
