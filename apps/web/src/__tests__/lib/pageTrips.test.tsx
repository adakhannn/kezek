/**
 * How many times in a row a page waits for the database (B-102). On the live site one question takes from 50 ms to a second, so a page is as slow as
 * the longest chain of questions that wait for each other, however many are asked at once. Here the whole page runs, from «who is asking» on.
 *
 * A number that has grown means that a question now waits for another one. Ask them together (CONTRIBUTING.md), or write down here why it has to wait.
 */
import type { ReactElement } from 'react';

import { createTripMock, type RecordedQuery } from '../api/testHelpers';

import Home from '@/app/(home)/page';
import AdministratorMessagesPage from '@/app/administrator/messages/page';
import AdministratorPage from '@/app/administrator/page';
import AdministratorQueuePage from '@/app/administrator/queue/page';
import BookingPage from '@/app/booking/[id]/page';
import CabinetBookingsPage from '@/app/cabinet/bookings/page';
import BookingsPage from '@/app/dashboard/bookings/page';
import EditBranchPage from '@/app/dashboard/branches/[id]/page';
import NewBranchPage from '@/app/dashboard/branches/new/page';
import BranchesPage from '@/app/dashboard/branches/page';
import DashboardLayout from '@/app/dashboard/layout';
import DashboardHome from '@/app/dashboard/page';
import SettingsPage from '@/app/dashboard/settings/page';
import StaffDetailPage from '@/app/dashboard/staff/[id]/page';
import StaffSchedulePage from '@/app/dashboard/staff/[id]/schedule/page';
import StaffSlotsPage from '@/app/dashboard/staff/[id]/slots/page';
import NewStaffPage from '@/app/dashboard/staff/new/page';
import StaffPage from '@/app/dashboard/staff/page';
import MasterBookingsPage from '@/app/staff/bookings/page';
import MasterLayout from '@/app/staff/layout';
import MasterHome from '@/app/staff/page';
import MasterSchedulePage from '@/app/staff/schedule/page';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { resolveViewerAudience } from '@/lib/clientAudience';
import { getShellViewer } from '@/lib/shellViewer';

jest.mock('server-only', () => ({}), { virtual: true });
// A kept answer that has to be read again counts as a question like any other.
jest.mock('next/cache', () => ({ unstable_cache: (read: unknown) => read }));
jest.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [] }) }));
jest.mock('next/navigation', () => ({ ...jest.requireActual('next/navigation'), notFound: () => { throw new Error('not found'); }, redirect: (to: string) => { throw new Error(`redirect to ${to}`); } }));
jest.mock('@/app/_components/i18n/server', () => ({ getServerLocale: async () => 'ru', getT: () => (key: string) => key }));
// The lists of the home page are sent after it: the page itself waits for none of them.
jest.mock('@/lib/homeCatalog', () => ({ loadHomeBoard: () => ({}), loadHomeKinds: jest.fn(), loadHomeFacts: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseServerClient: jest.fn(), createSupabaseAdminClient: jest.fn(), createSupabaseAnonClient: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));

const { logError } = jest.requireMock('@/lib/log');
const [USER, BIZ, BRANCH, STAFF, OTHER, BOOKING] = [1, 2, 3, 4, 5, 6].map((n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`);
const business = {
    id: BIZ, name: 'Салон', slug: 'salon', rating_score: null, tz: 'Asia/Bishkek', owner_id: USER, branch_limit: 3,
    contact_phone: null, contact_whatsapp: null, contact_email: null, website_url: null, in_catalog: true, walk_in_queue_mode: 'off',
};
/** The rows of a table: the first of them for maybeSingle(). */
const rows = (...list: unknown[]) => (query: RecordedQuery) => ({ data: query.calls.some(([method]) => method === 'maybeSingle') ? list[0] ?? null : list, count: list.length });

function open(tables: Parameters<typeof createTripMock>[0] = {}, rpcs: Record<string, unknown> = {}) {
    const client = createTripMock({
        user_current_business: rows({ biz_id: BIZ, business }),
        user_roles: rows({ biz_id: BIZ, role: { key: 'owner' }, business }),
        businesses: rows(business),
        branches: rows({ id: BRANCH, biz_id: BIZ, name: 'Центр', address: 'Ош', is_active: true, city: 'osh' }),
        staff: rows({ id: STAFF, biz_id: BIZ, branch_id: BRANCH, full_name: 'Айгуль', is_active: true, user_id: null }),
        ...tables,
    }, { user: { id: USER }, rpcs });
    const helpers = jest.requireMock('@/lib/supabaseHelpers');
    helpers.createSupabaseServerClient.mockResolvedValue(client);
    helpers.createSupabaseAdminClient.mockReturnValue(client);
    helpers.createSupabaseAnonClient.mockReturnValue(client);
    jest.requireMock('@/lib/supabaseService').getServiceClient.mockReturnValue(client);
    return client;
}
const card = { id: STAFF, biz_id: BIZ, branch_id: BRANCH, full_name: 'Айгуль', is_active: true, user_id: OTHER };
const visit = {
    id: BOOKING, status: 'confirmed', source: 'site', start_at: '2099-01-05T04:00:00Z', end_at: '2099-01-05T05:00:00Z', client_id: USER, biz_id: BIZ,
    branch_id: BRANCH, staff_id: STAFF, services: null, staff: { full_name: 'Айгуль' }, biz: business, branch: null, booking_services: [], reviews: [],
};
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const desk = { branch_admins: rows({ branches: { id: BRANCH, name: 'Центр', biz_id: BIZ, businesses: { name: 'Салон', tz: 'Asia/Bishkek' } } }) };
const anyBranch = { searchParams: Promise.resolve({}) };

beforeEach(() => jest.clearAllMocks());

test.each<[string, number, () => Promise<unknown>, Parameters<typeof open>?]>([
    ['the home of the cabinet', 2, () => DashboardHome(), [{}, { review_request_stats: { asked: 0, answered: 0 } }]],
    ['«Записи»', 2, () => BookingsPage({})],
    ['«Команда»', 2, () => StaffPage({})],
    ['«Новый мастер»', 2, () => NewStaffPage({ searchParams: Promise.resolve({ staff: STAFF }) })],
    ['the card of a master', 3, () => StaffDetailPage(params(STAFF)), [{}, { staff_private_fields: [card] }]],
    ['the schedule of a master', 2, () => StaffSchedulePage(params(STAFF))],
    ['the free times of a master', 2, () => StaffSlotsPage(params(STAFF))],
    ['«Филиалы»', 2, () => BranchesPage()],
    ['«Новый филиал»', 2, () => NewBranchPage()],
    ['a branch', 2, () => EditBranchPage(params(BRANCH))],
    ['«Настройки»', 2, () => SettingsPage()],
    ['the frame of the cabinet', 2, () => DashboardLayout({ children: null })],
    ['a master: the frame of their cabinet', 2, () => MasterLayout({ children: null })],
    ['a master: the home', 2, () => MasterHome(), [{}, { staff_private_fields: [card] }]],
    ['a master: their bookings', 2, () => MasterBookingsPage()],
    ['a master: their own schedule', 2, () => MasterSchedulePage()],
    ['an administrator: the day', 2, () => AdministratorPage(anyBranch), [desk]],
    ['an administrator: the queue', 2, () => AdministratorQueuePage(anyBranch), [desk]],
    ['an administrator: the messages', 1, () => AdministratorMessagesPage(anyBranch), [desk]],
    ['the bookings of a client', 1, () => CabinetBookingsPage()],
    ['a booking, opened by its client', 2, () => BookingPage(params(BOOKING)), [{ bookings: rows(visit) }]],
    ['a booking, opened by the team', 2, () => BookingPage(params(BOOKING)), [{ bookings: rows({ ...visit, client_id: OTHER }) }, { booking_history: { created_at: '2026-12-28T04:00:00Z' } }]],
    ['the header over every page', 1, () => getShellViewer()],
    ['the side a client has chosen', 1, () => resolveViewerAudience(), [{ profiles: rows({ audience: 'men' }) }]],
    ['the home page of a client', 1, () => Home({}), [{}, { walk_in_client_entries: [] }]],
    // Whether the day of a visit has been closed under it is a question about that visit.
    ['the home page of a client who has a visit', 2, () => Home({}), [{ bookings: rows(visit) }, { walk_in_client_entries: [] }]],
])('%s: %i', async (_name, waits, page, args = []) => {
    const { trips } = open(...args);
    const element = await page() as ReactElement;
    expect(logError).not.toHaveBeenCalled();
    expect(element.type).not.toBe(LoadFailedNotice);
    // The list of trips in the message shows which question waits for which.
    expect({ waits: trips.length, trips }).toEqual({ waits, trips });
});
