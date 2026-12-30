/**
 * How many times in a row a page waits for the database (B-102). On the live site one question takes from 50 ms to a second, so a page is as slow as
 * the longest chain of questions that wait for each other, however many are asked at once. Here the whole page runs, from «who is asking» on.
 *
 * A number that has grown means that a question now waits for another one. Ask them together (CONTRIBUTING.md), or write down here why it has to wait.
 */
import type { ReactElement } from 'react';

import { createTripMock, type RecordedQuery } from '../api/testHelpers';

import { viewerAnswer } from '@/__tests__/helpers/viewerAnswer';
import Home from '@/app/(home)/page';
import { ViewerMemory } from '@/app/_components/ViewerMemory';
import AdministratorMessagesPage from '@/app/administrator/messages/page';
import AdministratorPage from '@/app/administrator/page';
import AdministratorQueuePage from '@/app/administrator/queue/page';
import BookingPage from '@/app/booking/[id]/page';
import CabinetBookingsPage from '@/app/cabinet/bookings/page';
import ProfilePage from '@/app/cabinet/profile/page';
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
import SelectCabinetPage from '@/app/select-cabinet/page';
import MasterBookingsPage from '@/app/staff/bookings/page';
import MasterLayout from '@/app/staff/layout';
import MasterHome from '@/app/staff/page';
import MasterSchedulePage from '@/app/staff/schedule/page';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { resolveViewerAudience } from '@/lib/clientAudience';
import { getShellViewer } from '@/lib/shellViewer';
import { getViewerAtHand } from '@/lib/viewerAtHand';
import { VIEWER_COOKIE, viewerToText } from '@/lib/viewerMemory';

jest.mock('server-only', () => ({}), { virtual: true });
// In a render on the server React keeps the answer of a cached function until the page is done; the build of React that Jest loads does not.
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    cache: (read: (...args: unknown[]) => unknown) => (...args: unknown[]) => {
        const same = mockKept.find((kept) => kept.read === read && kept.args.length === args.length && kept.args.every((arg, n) => arg === args[n]));
        if (same) return same.answer;
        const answer = read(...args);
        mockKept.push({ read, args, answer });
        return answer;
    },
}));
// A kept answer that has to be read again counts as a question like any other.
jest.mock('next/cache', () => ({ unstable_cache: (read: unknown) => read }));
jest.mock('next/headers', () => ({
    headers: async () => mockRequest.headers,
    cookies: async () => ({ get: (name: string) => (mockRequest.cookies[name] ? { name, value: mockRequest.cookies[name] } : undefined), getAll: () => [] }),
}));
jest.mock('next/navigation', () => ({ ...jest.requireActual('next/navigation'), notFound: () => { throw new Error('not found'); }, redirect: (to: string) => { throw new Error(`redirect to ${to}`); } }));
jest.mock('@/app/_components/i18n/server', () => ({ getServerLocale: async () => 'ru', getT: () => (key: string) => key }));
// The lists of the home page are sent after it: the page itself waits for none of them.
jest.mock('@/lib/homeCatalog', () => ({ loadHomeBoard: () => ({}), loadHomeKinds: jest.fn(), loadHomeFacts: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseServerClient: jest.fn(), createSupabaseAdminClient: jest.fn(), createSupabaseAnonClient: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));

const mockKept: Array<{ read: unknown; args: unknown[]; answer: unknown }> = [];
const mockRequest = { headers: new Headers(), cookies: {} as Record<string, string> };
const { logError, logWarn } = jest.requireMock('@/lib/log');
const [USER, BIZ, BRANCH, STAFF, OTHER, BOOKING] = [1, 2, 3, 4, 5, 6].map((n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`);
const business = {
    id: BIZ, name: 'Салон', slug: 'salon', rating_score: null, tz: 'Asia/Bishkek', owner_id: USER, branch_limit: 3,
    contact_phone: null, contact_whatsapp: null, contact_email: null, website_url: null, in_catalog: true, walk_in_queue_mode: 'off',
};
/** What viewer_account() and viewer_home() say of the client who has opened the page. */
const viewer = {
    viewer_account: viewerAnswer(USER, { telegram: true, audience: 'men' }),
    viewer_home: { user_id: USER, favorites: [], queue: [], visit: null },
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

beforeEach(() => {
    jest.clearAllMocks();
    mockKept.length = 0;
    Object.assign(mockRequest, { headers: new Headers(), cookies: {} });
});
afterEach(() => jest.useRealTimers());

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
    ['the choice of a cabinet', 1, () => SelectCabinetPage(), [{}, { viewer_account: { ...viewer.viewer_account, owner: true } }]],
])('%s: %i', async (_name, waits, page, args = []) => {
    const { trips } = open(...args);
    const element = await page() as ReactElement;
    expect(logError).not.toHaveBeenCalled();
    expect(element.type).not.toBe(LoadFailedNotice);
    // The list of trips in the message shows which question waits for which.
    expect({ waits: trips.length, trips }).toEqual({ waits, trips });
});

/**
 * What a page knows about its signed-in person is one question of every page and one more of the home page, asked with «who is this» (W-006). They
 * used to be six and four: all at once, but a base that has been idle answers the first questions slowly, and many at once wait for each other. What
 * is missing here belongs into viewer_account() or viewer_home(), not into a question of its own.
 */
test.each<[string, string[], () => Promise<unknown>]>([
    ['the header over every page', ['viewer_account'], () => getShellViewer()],
    ['the header and the side a client has chosen', ['viewer_account'], () => Promise.all([getShellViewer(), resolveViewerAudience()])],
    ['the header and the profile', ['viewer_account'], () => Promise.all([getShellViewer(), ProfilePage()])],
    ['the home page of a client', ['viewer_account', 'viewer_home'], () => Home({})],
])('%s asks once: %j', async (_name, questions, page) => {
    const { trips } = open({}, viewer);
    await page();
    expect(logWarn).not.toHaveBeenCalled();
    expect(trips.map((trip) => trip.filter((name) => name !== 'auth.getUser').sort())).toEqual([questions]);
});

/**
 * Even one question takes from a third of a second to a second after a quiet while. So who has been here before waits for none of them: the page opened
 * anew is drawn from what the browser remembers, and the answers follow it (W-007).
 */
test.each<[string, () => Promise<unknown>]>([
    ['the header, the bar and the reminder', () => getViewerAtHand()],
    ['the side a client has chosen', () => resolveViewerAudience()],
    ['the home page', () => Home({})],
    ['what follows the page', () => ViewerMemory()],
])('with the memory of the browser nothing is waited for: %s', async (_name, page) => {
    // The clock of the database stands still: it does not answer at all.
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick'] });
    const waitedFor = async (cookies: Record<string, string>) => {
        mockKept.length = 0;
        Object.assign(mockRequest, { headers: new Headers({ 'sec-fetch-dest': 'document' }), cookies });
        open({}, viewer);
        const still = new Promise((resolve) => { setImmediate(resolve, 'the database'); });
        return Promise.race([page().then(() => 'nothing'), still]);
    };
    const session = JSON.stringify({ access_token: `h.${Buffer.from(JSON.stringify({ sub: USER })).toString('base64url')}.s` });
    const memory = viewerToText({
        userId: USER, accountLabel: 'Клиент', reminder: null, audience: null,
        roles: { hasDashboard: false, hasStaff: false, hasAdministrator: false, hasCabinet: true, hasAdmin: false },
    });
    await expect(waitedFor({ 'sb-test-auth-token': session })).resolves.toBe('the database');
    await expect(waitedFor({ 'sb-test-auth-token': session, [VIEWER_COOKIE]: memory })).resolves.toBe('nothing');
});
