import type { ComponentProps, ReactElement } from 'react';

import type BookingLayoutClient from '@/app/booking/[id]/BookingLayoutClient';
import BookingPage from '@/app/booking/[id]/page';

const maybeSingle = jest.fn();
const getUser = jest.fn();
jest.mock('@/lib/supabaseHelpers', () => ({
    createSupabaseServerClient: async () => ({
        from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }),
        auth: { getUser },
        rpc: jest.fn(),
    }),
}));
jest.mock('@/app/booking/[id]/BookingLayoutClient', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
const ownCards = jest.fn();
jest.mock('@/lib/supabaseService', () => ({
    getServiceClient: () => ({
        rpc: async () => ({ data: null, error: { message: 'BOOKING_FORBIDDEN' } }),
        from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ limit: ownCards }) }) }) }),
    }),
}));
const isBusinessOwner = jest.fn();
jest.mock('@/lib/staffApplicationApprovalService', () => ({ isBusinessOwner: (...args: unknown[]) => isBusinessOwner(...args) }));

const row = {
    id: 'b-1',
    status: 'confirmed',
    start_at: '2026-11-27T04:00:00Z',
    end_at: '2026-11-27T05:00:00Z',
    promotion_applied: null,
    subscription_applied: { plan_id: 'p-1' },
    client_id: 'client-1',
    services: { name_ru: 'Стрижка', name_ky: null, name_en: null },
    staff: { full_name: 'Айгуль' },
    biz: { tz: 'Asia/Bishkek', name: 'Салон Ак', slug: 'salon-ak', phones: ['+996 555 123 456', ''] },
    biz_id: 'biz-1',
    branch_id: 'branch-1',
    staff_id: 'staff-1',
    reviews: [{ id: 'r-1', rating: 5, comment: null }],
    branch: [{ name: 'Филиал Центр', address: 'ул. Ленина, 1' }],
    booking_services: [],
};

async function pageProps(): Promise<ComponentProps<typeof BookingLayoutClient>> {
    const element = (await BookingPage({ params: Promise.resolve({ id: 'b-1' }) })) as ReactElement<ComponentProps<typeof BookingLayoutClient>>;
    return element.props;
}

beforeEach(() => {
    isBusinessOwner.mockResolvedValue(false);
    ownCards.mockResolvedValue({ data: [], error: null });
    maybeSingle.mockResolvedValue({ data: row, error: null });
});

test('the booking client gets the client view with the end, branch and package', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'client-1' } } });
    const props = await pageProps();
    expect(props.viewer).toBe('client');
    expect(props.endAt?.toISOString()).toBe('2026-11-27T05:00:00.000Z');
    expect(props.branch).toEqual({ name: 'Филиал Центр', address: 'ул. Ленина, 1', lat: null, lon: null });
    expect(props.subscriptionApplied).toEqual({ plan_id: 'p-1' });
    expect(props.salonSlug).toBe('salon-ak');
    expect(props).toMatchObject({ phone: '+996 555 123 456', whatsapp: '+996 555 123 456' });
    expect(props.ids).toEqual({ bizId: 'biz-1', branchId: 'branch-1', staffId: 'staff-1' });
    expect(props.review).toEqual({ id: 'r-1', rating: 5, comment: null });
});

// docs/BUGS.md B-041: a business approved from an application has no businesses.phones, its contacts are in the new fields.
test('the branch\'s own contacts come first, then the business\'s', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'client-1' } } });
    maybeSingle.mockResolvedValue({ data: {
        ...row,
        biz: { ...row.biz, phones: null, contact_phone: '+996 555 000 001', contact_whatsapp: '+996 555 000 002' },
        branch: [{ ...row.branch[0], contact_phone: '+996 700 000 003', contact_whatsapp: null, inherit_business_contacts: true }],
    }, error: null });
    await expect(pageProps()).resolves.toMatchObject({ phone: '+996 700 000 003', whatsapp: '+996 555 000 002' });
});

test('anyone else who reads it through RLS (a master, a manager) gets the staff view', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'staff-user' } } });
    const props = await pageProps();
    expect(props.viewer).toBe('staff');
    expect(props.review).toBeNull();
    expect(props.teamList).toBeNull();
});

test('the owner goes back to the bookings of the business, a master to their own', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'staff-user' } } });
    ownCards.mockResolvedValue({ data: [{ id: 'staff-1' }], error: null });
    await expect(pageProps()).resolves.toMatchObject({ teamList: '/staff/bookings' });
    isBusinessOwner.mockResolvedValue(true);
    await expect(pageProps()).resolves.toMatchObject({ teamList: '/dashboard/bookings' });
    // The card is shown without the way back when it could not be found.
    isBusinessOwner.mockRejectedValue(new Error('boom'));
    await expect(pageProps()).resolves.toMatchObject({ viewer: 'staff', teamList: null });
});
