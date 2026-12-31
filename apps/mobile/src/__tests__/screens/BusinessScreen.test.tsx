/**
 * The salon page of direction C «Ритм» (docs/design/CLIENT_DESIGN_DIRECTION.md §5.2, package M3):
 * identity with the opening state, branch switch, the free-time panel from package S, the service
 * picker with the summary bar, the master filter, the entry params from home, and the old page
 * rules that stay (links, contacts, the «getting ready» state).
 */
import React from 'react';
import { Linking, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { addCalendarDays, homeToday } from '@shared-client/homePlates';

import BusinessScreen, { BusinessPageContent } from '../../screens/business/BusinessScreen';
import {
    formatServicePrice,
    promotionTitle,
    resolvePublicContacts,
    sanitizeDirectoryLinks,
    type BusinessPageData,
} from '../../screens/business/businessPageModel';
import { salonAvailabilityPath } from '../../screens/business/salon/salonAvailability';
import { readSalonHours } from '../../screens/business/salon/salonHours';
import {
    groupBySpecialty,
    initialBranchId,
    initialPanelDay,
    listedServices,
    mapSelectionToBranch,
    notCombinableIds,
    openingStateOf,
    openingStateText,
    selectionForMaster,
    summaryTitle,
} from '../../screens/business/salon/salonModel';
import { fetchBusinessPage } from '../../screens/business/useBusinessPageData';
import { createTranslate } from '../../i18n';
import { apiRequest } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { NavigationSessionProvider } from '../../navigation/NavigationSessionContext';
import { createTestQueryClient } from '../testQueryClient';

const mockNavigate = jest.fn();
const mockSetOptions = jest.fn();
const mockSetParams = jest.fn();
const mockNavigation = { navigate: mockNavigate, popTo: mockNavigate, setOptions: mockSetOptions, setParams: mockSetParams };
let mockRouteParams: Record<string, unknown> = { slug: 'salon' };

jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNavigation,
    useRoute: () => ({ params: mockRouteParams }),
}));
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../lib/analytics', () => ({ trackMobileEvent: jest.fn() }));
jest.setTimeout(30000);

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const ru = createTranslate('ru');
const TODAY = homeToday();
const TOMORROW = addCalendarDays(TODAY, 1);

const data: BusinessPageData = {
    business: {
        id: 'biz-1',
        slug: 'salon',
        name: 'Salon Aru',
        address: 'Ош, Ленина 1',
        phones: ['+996555000111'],
        contact_phone: '+996555000111',
        contact_whatsapp: '+996555000222',
        contact_email: null,
        website_url: 'http://insecure.example',
        review_avg: 4.25,
        review_count: 12,
        tz: 'Asia/Bishkek',
    },
    branches: [
        {
            id: 'br-1',
            name: 'Центр',
            address: 'Ленина 1',
            review_avg: 4.8,
            review_count: 37,
            directory_links: {
                instagram: 'instagram.com/salon',
                two_gis: 'https://evil.example/2gis',
                google_maps: 'https://maps.google.com/?q=1',
                yandex_maps: null,
            },
            inherit_business_contacts: true,
        },
    ],
    services: [
        { id: 's-1', name_ru: 'Стрижка', name_en: 'Haircut', duration_min: 45, price_from: 1000, price_to: 1500, branch_id: 'br-1', specialty: 'hair' },
        { id: 's-2', name_ru: 'Борода', duration_min: 30, price_from: 600, price_to: 600, branch_id: 'br-1', specialty: 'barber' },
        { id: 's-3', name_ru: 'Укладка', duration_min: 30, price_from: null, price_to: null, branch_id: 'br-1' },
    ],
    staff: [
        { id: 'st-1', full_name: 'Айгуль', branch_id: 'br-1', avatar_url: null, review_avg: null, review_count: 1 },
        { id: 'st-2', full_name: 'Бакыт', branch_id: 'br-1', avatar_url: null, review_avg: null, review_count: 0 },
    ],
    promotions: [
        {
            id: 'p-1',
            branch_id: 'br-1',
            promotion_type: 'first_visit_discount',
            title_ru: '',
            description_ru: 'Для новых клиентов на любую услугу',
            params: { discount_percent: 20 },
            valid_to: '2099-12-31',
        },
    ],
};

/** A package S answer for one branch: 09:00–21:00, free cells at the given indexes. */
function sAnswer(branchId: string, freeCells: number[], nearest: { day: string; startAt: string } | null = null) {
    const mask = Array.from({ length: 24 }, (_, index) => (freeCells.includes(index) ? '1' : '0')).join('');
    return {
        ok: true,
        data: {
            day: TODAY,
            generatedAt: new Date().toISOString(),
            businesses: [{
                bizId: 'biz-1',
                tz: 'Asia/Bishkek',
                hasPromotion: false,
                nearest: null,
                branches: [{
                    branchId,
                    status: 'ok',
                    hours: [{ start: '00:00', end: '23:59' }],
                    window: { start: '09:00', end: '21:00' },
                    cellMin: 30,
                    mask,
                    freeCount: freeCells.length,
                    nearest,
                }],
            }],
        },
    };
}

type Links = { service_id: string; staff_id: string }[];

/** A supabase query chain that answers `result` whatever filters are applied. */
function chain(result: unknown) {
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'in', 'order', 'limit', 'gte', 'lt']) builder[method] = jest.fn(() => builder);
    builder.maybeSingle = jest.fn(async () => result);
    builder.then = (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
    return builder;
}

function mockSupabase({ page = data, links = [] as Links } = {}) {
    (supabase.rpc as jest.Mock).mockImplementation(async (name: string) =>
        name === 'online_hidden_staff_ids' ? { data: [], error: null } : { data: true, error: null });
    (supabase.from as jest.Mock).mockImplementation((name: string) => {
        switch (name) {
            case 'businesses':
                return chain({ data: page.business, error: null });
            case 'branches':
                return chain({ data: page.branches, error: null });
            case 'services':
                return chain({ data: page.services, error: null });
            case 'staff':
                return chain({ data: page.staff, error: null });
            case 'branch_promotions':
                return chain({ data: page.promotions, error: null });
            case 'service_staff':
                return chain({ data: links, error: null });
            default:
                return chain({ data: [], error: null });
        }
    });
}

function mockApi(availability: (endpoint: string) => unknown, hours?: unknown) {
    api.mockImplementation(async (endpoint: string) => {
        if (hours && endpoint === '/public/salons/salon/hours') return { ok: true, data: hours } as never;
        if (endpoint.startsWith('/api/public/work-locations')) return { ok: true, data: [], availabilityComplete: true } as never;
        if (endpoint.startsWith('/public/availability')) return availability(endpoint) as never;
        throw new Error(`unexpected ${endpoint}`);
    });
}

function availabilityCalls() {
    return api.mock.calls.filter(([endpoint]) => endpoint.startsWith('/public/availability'));
}

function renderContent(props: Partial<React.ComponentProps<typeof BusinessPageContent>> = {}) {
    const onChooseTime = jest.fn();
    const view = render(
        <QueryClientProvider client={createTestQueryClient()}>
            <BusinessPageContent data={data} onChooseTime={onChooseTime} onOpenMap={jest.fn()} {...props} />
        </QueryClientProvider>,
    );
    return { ...view, onChooseTime };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockRouteParams = { slug: 'salon' };
    mockSupabase();
    mockApi((endpoint) => sAnswer(new URLSearchParams(endpoint.split('?')[1]).get('branch')!, [2, 3]));
});

describe('business page model', () => {
    test('directory links lead only to their own service, as on the web', () => {
        expect(sanitizeDirectoryLinks(data.branches[0].directory_links)).toEqual({
            instagram: 'https://instagram.com/salon',
            two_gis: null,
            google_maps: 'https://maps.google.com/?q=1',
            yandex_maps: null,
        });
    });

    test('contacts: branch values, then the business ones; only an https website', () => {
        expect(resolvePublicContacts(data.business, data.branches[0])).toEqual({
            phone: '+996555000111',
            whatsapp: '+996555000222',
            email: null,
            website: null,
        });
        expect(resolvePublicContacts(data.business, { ...data.branches[0], inherit_business_contacts: false }).phone).toBeNull();
    });

    test('prices and promotion texts', () => {
        expect(formatServicePrice(data.services[0], ru)).toBe(`${(1000).toLocaleString('ru-RU')}–${(1500).toLocaleString('ru-RU')} сом`);
        expect(formatServicePrice(data.services[2], ru)).toBe('Цена по запросу');
        // The base keeps 0 for a price that was not filled in: that is not «0 сом».
        expect(formatServicePrice({ price_from: 0, price_to: 0 }, ru)).toBe('Цена по запросу');
        expect(formatServicePrice({ price_from: 0, price_to: 700 }, ru)).toBe('700 сом');
        expect(promotionTitle(data.promotions[0], ru)).toBe('Скидка 20% на первый визит');
        expect(promotionTitle({ ...data.promotions[0], title_ru: 'Осень', title_en: 'Autumn' }, createTranslate('en'))).toBe('Autumn');
    });
});

describe('salon page rules (M3)', () => {
    const branches = [{ id: 'b-yug', name: 'Юг' }, { id: 'b-center', name: 'Центр' }];

    test('opens on the branch param, else the preticked service’s branch, else the first by name; the day within the 14 S days', () => {
        expect(initialBranchId(branches, 'b-yug')).toBe('b-yug');
        expect(initialBranchId(branches, 'unknown')).toBe('b-center');
        const preticked = { serviceIds: ['s-yug'], services: [{ id: 's-yug', branch_id: 'b-yug' }] };
        expect(initialBranchId(branches, undefined, preticked)).toBe('b-yug');
        expect(initialBranchId(branches, 'b-center', preticked)).toBe('b-center');
        // A preticked service that is gone: the first branch by name with services (Центр has none here).
        expect(initialBranchId(branches, undefined, { serviceIds: ['gone'], services: preticked.services })).toBe('b-yug');
        expect(initialBranchId([], undefined)).toBeNull();
        // Without a param the first branch by name that has a bookable service; none has → the first by name.
        const onlyYug = { serviceIds: [], services: [{ id: 's-yug', branch_id: 'b-yug' }] };
        expect(initialBranchId(branches, undefined, onlyYug)).toBe('b-yug');
        expect(initialBranchId(branches, 'b-center', onlyYug)).toBe('b-center');
        expect(initialBranchId(branches, undefined, { serviceIds: [], services: [] })).toBe('b-center');
        expect(initialPanelDay(undefined, TODAY)).toBe(TODAY);
        expect(initialPanelDay(TOMORROW, TODAY)).toBe(TOMORROW);
        expect(initialPanelDay(addCalendarDays(TODAY, 14), TODAY)).toBe(TODAY);
        expect(initialPanelDay(addCalendarDays(TODAY, -1), TODAY)).toBe(TODAY);
        expect(initialPanelDay('soon', TODAY)).toBe(TODAY);
    });

    test('groups follow the tiles order, «Другое» last; the home tile comes first', () => {
        expect(groupBySpecialty(data.services, null).map((group) => group.slug)).toEqual(['hair', 'barber', null]);
        expect(groupBySpecialty(data.services, 'barber').map((group) => group.slug)).toEqual(['barber', 'hair', null]);
    });

    test('who does what: listed services, the master filter and non-combinable rows', () => {
        const links = [
            { service_id: 's-1', staff_id: 'st-1' },
            { service_id: 's-2', staff_id: 'st-2' },
            { service_id: 's-3', staff_id: 'st-1' },
            { service_id: 's-3', staff_id: 'st-2' },
            { service_id: 's-9', staff_id: 'st-away' },
        ];
        const rules = { links, staffAtBranch: [{ id: 'st-1' }, { id: 'st-2' }] };
        const services = [...data.services, { ...data.services[0], id: 's-9' }];
        // Nobody at the branch does s-9: it is not listed (as the flow's service step).
        expect(listedServices(services, rules, null).map((item) => item.id)).toEqual(['s-1', 's-2', 's-3']);
        expect(listedServices(services, rules, 'st-2').map((item) => item.id)).toEqual(['s-2', 's-3']);
        // Without links (or before they load) nothing is restricted.
        expect(listedServices(services, null, 'st-2')).toHaveLength(4);
        expect([...notCombinableIds(services, ['s-1'], rules, null)].sort()).toEqual(['s-2', 's-9']);
        expect([...notCombinableIds(services, [], rules, null)]).toEqual([]);
        expect([...notCombinableIds(services, ['s-3'], rules, 'st-1')].sort()).toEqual(['s-2', 's-9']);
        expect(selectionForMaster(['s-1', 's-3'], rules, 'st-2')).toEqual(['s-3']);
    });

    test('another branch keeps the same services by name and drops the rest', () => {
        const services = [
            { id: 'a1', name_ru: 'Стрижка', branch_id: 'A' },
            { id: 'a2', name_ru: 'Борода', branch_id: 'A' },
            { id: 'b1', name_ru: ' стрижка ', branch_id: 'B' },
        ];
        expect(mapSelectionToBranch(['a1', 'a2'], services, 'B')).toEqual(['b1']);
    });

    test('opening state from today’s hours', () => {
        const hours = [{ start: '09:00', end: '13:00' }, { start: '14:00', end: '20:00' }];
        expect(openingStateOf(hours, 8 * 60)).toEqual({ kind: 'opensAt', at: '09:00' });
        expect(openingStateOf(hours, 10 * 60)).toEqual({ kind: 'open', until: '13:00' });
        expect(openingStateOf(hours, 13 * 60 + 30)).toEqual({ kind: 'opensAt', at: '14:00' });
        expect(openingStateOf(hours, 21 * 60)).toEqual({ kind: 'closed' });
        expect(openingStateOf([], 10 * 60)).toEqual({ kind: 'closedToday' });
        expect(openingStateOf([{ start: '00:00', end: '23:59' }], 23 * 60 + 30)).toEqual({ kind: 'allDay' });
        expect(openingStateOf(undefined, 10 * 60)).toBeNull();
        expect(openingStateText({ kind: 'open', until: '20:00' }, ru)).toBe('Открыто до 20:00');
        expect(openingStateText({ kind: 'opensAt', at: '09:00' }, ru)).toBe('Закрыто · откроется в 09:00');
        expect(openingStateText({ kind: 'opensAt', at: '09:00' }, createTranslate('ky'))).toBe('Жабык · 09:00 ачылат');
        expect(openingStateText({ kind: 'closedToday' }, createTranslate('ky'))).toBe('Бүгүн дем алыш');
        expect(openingStateText({ kind: 'open', until: '20:00' }, createTranslate('en'))).toBe('Open until 20:00');
    });

    test('summary bar title: count and summed prices in three languages', () => {
        const one = summaryTitle([data.services[1]], ru);
        expect(one).toBe('1 услуга · 600 сом');
        expect(summaryTitle(data.services.slice(0, 2), ru)).toBe(`2 услуги · ${(1600).toLocaleString('ru-RU')}–${(2100).toLocaleString('ru-RU')} сом`);
        expect(summaryTitle(data.services.slice(0, 2), createTranslate('ky'))).toMatch(/^2 кызмат · /);
        expect(summaryTitle([data.services[1]], createTranslate('en'))).toBe(`1 service · ${formatServicePrice(data.services[1], createTranslate('en'))}`);
    });

    test('S request: slug and branch, sorted services, staff; audience only without services', () => {
        const base = { slug: 'salon', branchId: 'br-1', day: TODAY, staffId: null, audience: 'men' as const };
        expect(salonAvailabilityPath({ ...base, serviceIds: [] })).toBe(`/public/availability?day=${TODAY}&slug=salon&branch=br-1&audience=men`);
        expect(salonAvailabilityPath({ ...base, serviceIds: ['s-2', 's-1'], staffId: 'st-1' }))
            .toBe(`/public/availability?day=${TODAY}&slug=salon&branch=br-1&service=s-1&service=s-2&staff=st-1`);
    });
});

describe('BusinessPageContent', () => {
    beforeEach(() => {
        jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    });

    afterEach(() => jest.restoreAllMocks());

    test('«Записаться в чате» appears only when the salon has it on; a failed status read leaves the page as it was', async () => {
        // The default mock throws for the status read: no entry, the rest of the page is there.
        const first = renderContent();
        expect(await screen.findByText('Свободно 10:00–11:00', {}, { timeout: 5000 })).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/public/salons/salon/assistant');
        expect(screen.queryByTestId('client-chat-entry')).toBeNull();
        first.unmount();

        const base = api.getMockImplementation()!;
        api.mockImplementation(async (endpoint: string, options?: unknown) => (endpoint === '/api/public/salons/salon/assistant'
            ? { ok: true, enabled: true, viewer: null } as never
            : base(endpoint, options as never)));
        renderContent();
        expect(await screen.findByText('Записаться в чате', {}, { timeout: 5000 })).toBeTruthy();
        // Nobody is signed in here: the entry asks to sign in; the services below still pick as before.
        expect(screen.getByText('Войдите, чтобы записаться в чате')).toBeTruthy();
        expect(screen.getByTestId('business-services')).toBeTruthy();
    });

    test('identity, the free-time panel, grouped services, masters, branches with route and call', async () => {
        renderContent();

        expect(screen.getByText('Salon Aru')).toBeTruthy();
        // The opening state comes from package S once it answers (today's hours).
        expect(await screen.findByText('★ 4.3 · 12 отзывов · Сегодня круглосуточно', {}, { timeout: 5000 })).toBeTruthy();
        // The panel: the day, the scope, the visible text alternative of the strip; S called without auth.
        expect(screen.getByText('Сегодня')).toBeTruthy();
        expect(screen.getByTestId('business-panel-scope').props.children).toBe('все мастера');
        expect(await screen.findByText('Свободно 10:00–11:00')).toBeTruthy();
        expect(screen.getByText('Выберите услуги — покажем точное время')).toBeTruthy();
        expect(availabilityCalls()[0]).toEqual([`/public/availability?day=${TODAY}&slug=salon&branch=br-1`, { skipAuth: true }]);

        // Groups by specialty («Другое» last), duration and price on each row.
        expect(screen.getByText('Волосы')).toBeTruthy();
        expect(screen.getByText('Барбершоп')).toBeTruthy();
        expect(screen.getByText('Другое')).toBeTruthy();
        expect(screen.getByText('45 мин')).toBeTruthy();
        // The first promotion of the branch is one magenta line; no «Акции» section.
        expect(screen.getByText('Скидка 20% на первый визит')).toBeTruthy();
        expect(screen.queryByText('Для новых клиентов на любую услугу')).toBeNull();
        // Anchor tabs and the sections they lead to.
        expect(screen.getByTestId('business-tab-services')).toBeTruthy();
        expect(screen.getByTestId('business-tab-masters')).toBeTruthy();
        expect(screen.getByTestId('business-tab-branches')).toBeTruthy();
        expect(screen.queryByTestId('business-tab-about')).toBeNull();
        expect(screen.getByText('Айгуль')).toBeTruthy();
        // No summary bar before a service is ticked.
        expect(screen.queryByTestId('business-summary')).toBeNull();

        // Only the links of their own services; 2GIS pointed elsewhere and is hidden.
        expect(screen.getByLabelText('Instagram')).toBeTruthy();
        expect(screen.queryByLabelText('2ГИС')).toBeNull();
        fireEvent.press(screen.getByLabelText('Маршрут до филиала «Центр»'));
        expect(Linking.openURL).toHaveBeenCalledWith('https://maps.google.com/?q=1');
        fireEvent.press(screen.getByLabelText('Позвонить в филиал «Центр»'));
        expect(Linking.openURL).toHaveBeenCalledWith('tel:+996555000111');
        expect(screen.getByText('Контакты')).toBeTruthy();
    });

    test('the hours of the week and the closed dates stand under the branch', async () => {
        const day = [{ start: '09:00', end: '20:00' }];
        const open = { 1: day, 2: day, 3: day, 4: day, 5: day, 6: day, 0: [] };
        mockApi((endpoint) => sAnswer(new URLSearchParams(endpoint.split('?')[1]).get('branch')!, [2, 3]), {
            tz: 'Asia/Bishkek',
            branches: [{ branchId: 'br-1', week: open, closures: [{ from: TODAY, to: TODAY, note: 'Санитарный день' }] }],
        });
        renderContent();
        expect(await screen.findByText('Пн–Сб', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('09:00–20:00')).toBeTruthy();
        expect(screen.getByText('выходной')).toBeTruthy();
        expect(screen.getByLabelText('Часы работы: Пн–Сб 09:00–20:00; Вс выходной')).toBeTruthy();
        expect(screen.getByText('Филиал сегодня закрыт. Санитарный день')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/public/salons/salon/hours', { skipAuth: true });
    });

    test('without an answer about the hours the branch stays as it was', async () => {
        renderContent();
        expect(await screen.findByText('Свободно 10:00–11:00', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByTestId('business-branch-br-1')).toBeTruthy();
        expect(screen.queryByTestId('business-branch-hours')).toBeNull();
    });

    test('readSalonHours takes the answer as it is and leaves out what it cannot read', () => {
        expect(readSalonHours({ tz: 'Asia/Bishkek', branches: [
            { branchId: 'a', week: { 1: [{ start: '09:00', end: '18:00' }, { start: 9 }], 9: [], x: [] }, closures: [{ from: '2026-12-31', to: '2027-01-01' }, { from: 'x', to: 'y' }] },
            { week: {} },
        ] })).toEqual({ a: { week: { 1: [{ start: '09:00', end: '18:00' }] }, closures: [{ from: '2026-12-31', to: '2027-01-01', note: null }] } });
        for (const value of [null, 'x', {}, { tz: 'Asia/Bishkek' }, { branches: 'x' }]) expect(readSalonHours(value)).toBeNull();
    });

    test('ticking services: the summary bar, the panel for those services, «Выбрать время» with the choice', async () => {
        const { onChooseTime } = renderContent();
        await screen.findByText('Свободно 10:00–11:00', {}, { timeout: 5000 });

        fireEvent.press(screen.getByTestId('business-service-s-1'));
        expect(screen.getByTestId('business-service-s-1').props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
        expect(screen.getByText(`1 услуга · ${(1000).toLocaleString('ru-RU')}–${(1500).toLocaleString('ru-RU')} сом`)).toBeTruthy();
        expect(screen.getByTestId('business-panel-scope').props.children).toBe('для выбранных услуг');
        expect(screen.queryByText('Выберите услуги — покажем точное время')).toBeNull();
        await waitFor(() => expect(availabilityCalls().some(([endpoint]) => endpoint.includes('service=s-1'))).toBe(true));

        fireEvent.press(screen.getByTestId('business-service-s-2'));
        expect(screen.getByText('Стрижка, Борода')).toBeTruthy();
        fireEvent.press(screen.getByText('Выбрать время'));
        expect(onChooseTime).toHaveBeenCalledWith({ branch: 'br-1', service: ['s-1', 's-2'], day: TODAY });

        fireEvent.press(screen.getByTestId('business-service-s-1'));
        fireEvent.press(screen.getByTestId('business-service-s-2'));
        expect(screen.queryByTestId('business-summary')).toBeNull();
    });

    test('a service no master can do together with the choice is dimmed and says why', async () => {
        mockSupabase({ links: [{ service_id: 's-1', staff_id: 'st-1' }, { service_id: 's-2', staff_id: 'st-2' }, { service_id: 's-3', staff_id: 'st-1' }] });
        renderContent();
        await waitFor(() => expect(supabase.from).toHaveBeenCalledWith('service_staff'));
        await screen.findByText('Свободно 10:00–11:00', {}, { timeout: 5000 });

        fireEvent.press(screen.getByTestId('business-service-s-1'));
        await waitFor(() => expect(screen.getByTestId('business-service-s-2').props.accessibilityState).toEqual(expect.objectContaining({ disabled: true })));
        expect(screen.getByText('Нельзя совместить с выбранным')).toBeTruthy();
        expect(screen.getByTestId('business-service-s-3').props.accessibilityState).toEqual(expect.objectContaining({ disabled: false }));
    });

    test('a master card sets the filter chip over their services; «×» clears it', async () => {
        mockSupabase({ links: [{ service_id: 's-1', staff_id: 'st-1' }, { service_id: 's-2', staff_id: 'st-2' }] });
        const { onChooseTime } = renderContent();
        await waitFor(() => expect(supabase.from).toHaveBeenCalledWith('service_staff'));
        await screen.findByText('Свободно 10:00–11:00', {}, { timeout: 5000 });

        fireEvent.press(screen.getByTestId('business-master-st-2'));
        await waitFor(() => expect(screen.getByTestId('business-master-filter')).toBeTruthy());
        expect(screen.getByText('Мастер: Бакыт')).toBeTruthy();
        expect(screen.queryByTestId('business-service-s-1')).toBeNull();
        expect(screen.getByTestId('business-panel-scope').props.children).toBe('Бакыт');
        await waitFor(() => expect(availabilityCalls().some(([endpoint]) => endpoint.includes('staff=st-2'))).toBe(true));

        fireEvent.press(screen.getByTestId('business-service-s-2'));
        fireEvent.press(screen.getByText('Выбрать время'));
        expect(onChooseTime).toHaveBeenCalledWith({ branch: 'br-1', service: ['s-2'], staff: 'st-2', day: TODAY });

        fireEvent.press(screen.getByLabelText('Убрать мастера'));
        expect(screen.queryByTestId('business-master-filter')).toBeNull();
        expect(screen.getByTestId('business-service-s-1')).toBeTruthy();
    });

    test('a master without services: one sentence instead of «мест нет», and «×» brings the salon back', async () => {
        mockSupabase({ links: [{ service_id: 's-1', staff_id: 'st-1' }] });
        renderContent();
        await waitFor(() => expect(supabase.from).toHaveBeenCalledWith('service_staff'));
        await screen.findByText('Свободно 10:00–11:00', {}, { timeout: 5000 });

        fireEvent.press(screen.getByTestId('business-master-st-2'));
        expect((await screen.findByTestId('business-services-empty')).props.children).toBe('У этого мастера нет услуг в этом филиале');
        expect(screen.queryByTestId('business-panel-scope')).toBeNull();
        expect(screen.queryByText('Выберите услуги — покажем точное время')).toBeNull();

        fireEvent.press(screen.getByTestId('business-master-filter-clear'));
        expect(screen.queryByTestId('business-services-empty')).toBeNull();
        expect(screen.getByTestId('business-panel-scope').props.children).toBe('все мастера');
    });

    test('two branches: the switch changes the services and the panel, and keeps a service both have', async () => {
        const twoBranches: BusinessPageData = {
            ...data,
            branches: [data.branches[0], { id: 'br-2', name: 'Юг', address: 'Кыргызстан, Ош, улица Масалиева, 44' }],
            services: [...data.services, { ...data.services[0], id: 's-21', branch_id: 'br-2' }],
            staff: [...data.staff, { id: 'st-3', full_name: 'Гуля', branch_id: 'br-2' }],
        };
        mockSupabase({ page: twoBranches });
        renderContent({ data: twoBranches });
        await screen.findByText('Свободно 10:00–11:00', {}, { timeout: 5000 });
        fireEvent.press(screen.getByTestId('business-service-s-1'));

        fireEvent.press(screen.getByTestId('business-branch-option-br-2'));
        expect(screen.getAllByText('улица Масалиева, 44').length).toBeGreaterThan(0);
        expect(screen.queryByTestId('business-service-s-2')).toBeNull();
        expect(screen.getByTestId('business-service-s-21').props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
        expect(screen.getByText('Гуля')).toBeTruthy();
        expect(screen.queryByText('Айгуль')).toBeNull();
        // P17: the promotion is in «Центр»; «Юг» points to it instead of showing nothing.
        expect(screen.getByText('В других филиалах есть акции')).toBeTruthy();
        await waitFor(() => expect(availabilityCalls().some(([endpoint]) => endpoint.includes('branch=br-2'))).toBe(true));
    });

    test('opens from home on the branch, day and tile; services and master from the params', async () => {
        const twoBranches: BusinessPageData = {
            ...data,
            branches: [data.branches[0], { id: 'br-2', name: 'Юг', address: null }],
            services: [...data.services, { ...data.services[1], id: 's-22', branch_id: 'br-2' }, { ...data.services[0], id: 's-21', branch_id: 'br-2' }],
            staff: [...data.staff, { id: 'st-3', full_name: 'Гуля', branch_id: 'br-2' }],
        };
        renderContent({ data: twoBranches, params: { branch: 'br-2', day: TOMORROW, specialty: 'barber', service: ['s-22'], staff: 'st-3' } });
        expect(screen.getByTestId('business-branch-option-br-2').props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
        expect(screen.getByText('Завтра')).toBeTruthy();
        // What the master does is not known yet: their list waits, the choice from the link already stands in the bar.
        expect(screen.getByTestId('business-services-loading')).toBeTruthy();
        expect(screen.getByTestId('business-summary')).toBeTruthy();
        expect((await screen.findByTestId('business-service-s-22', {}, { timeout: 5000 })).props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
        expect(screen.getByTestId('business-master-filter')).toBeTruthy();
        // The tile's group comes first.
        const json = JSON.stringify(screen.toJSON());
        expect(json.indexOf('Барбершоп')).toBeLessThan(json.indexOf('Волосы'));
        await waitFor(() => expect(availabilityCalls()[0][0]).toBe(`/public/availability?day=${TOMORROW}&slug=salon&branch=br-2&service=s-22&staff=st-3`));
    });

    test('the short link of a master opens the branch where the master works now', async () => {
        const id = (end: string) => `00000000-0000-4000-8000-0000${end}`;
        const twoBranches: BusinessPageData = {
            ...data,
            branches: [data.branches[0], { id: id('000000b2'), name: 'Юг', address: null }],
            services: [...data.services, { ...data.services[1], id: 's-22', branch_id: id('000000b2') }],
            staff: [...data.staff, { id: id('000000a3'), full_name: 'Гуля', branch_id: id('000000b2') }],
        };
        const branchIsOpen = (branch: string) => expect(screen.getByTestId(`business-branch-option-${branch}`).props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
        const view = renderContent({ data: twoBranches, params: { staff: '000000a3' } });
        branchIsOpen(id('000000b2'));
        expect(screen.getByTestId('business-master-filter')).toBeTruthy();
        view.unmount();

        const branch = renderContent({ data: twoBranches, params: { branch: '000000b2' } });
        branchIsOpen(id('000000b2'));
        expect(screen.queryByTestId('business-master-filter')).toBeNull();
        branch.unmount();

        // The master has left: the poster still opens the business.
        renderContent({ data: twoBranches, params: { staff: '000000ff' } });
        branchIsOpen('br-1');
        expect(screen.queryByTestId('business-master-filter')).toBeNull();
    });

    test('no free time that day: «ближайшее» moves the panel to that day; a failed answer offers «Повторить»', async () => {
        mockApi(() => sAnswer('br-1', [], { day: TOMORROW, startAt: `${TOMORROW}T04:00:00Z` }));
        const first = renderContent();
        expect(await screen.findByText('Сегодня мест нет', {}, { timeout: 5000 })).toBeTruthy();
        await act(async () => {
            fireEvent.press(screen.getByLabelText('ближайшее: завтра, 10:00'));
        });
        await waitFor(() => expect(availabilityCalls().some((call) => String(call[0]).includes(`day=${TOMORROW}`))).toBe(true));
        expect(await screen.findByText('Завтра мест нет')).toBeTruthy();
        first.unmount();

        mockApi(() => { throw new Error('503'); });
        renderContent();
        expect(await screen.findByText('Не удалось загрузить свободное время', {}, { timeout: 5000 })).toBeTruthy();
        const calls = availabilityCalls().length;
        mockApi((endpoint) => sAnswer(new URLSearchParams(endpoint.split('?')[1]).get('branch')!, [4]));
        await act(async () => {
            fireEvent.press(screen.getByLabelText('Повторить'));
        });
        expect(availabilityCalls().length).toBeGreaterThan(calls);
        expect(await screen.findByText('Свободно 11:00–11:30')).toBeTruthy();
        fireEvent.press(screen.getByTestId('business-service-s-1'));
        expect(screen.getByTestId('business-summary')).toBeTruthy();
    });

    test('the panel is as high while it waits as with any answer: the services under it stay where they are (B-128)', async () => {
        const height = () => StyleSheet.flatten(screen.getByTestId('business-panel-body').props.style).minHeight;
        let come: (answer: unknown) => void = () => undefined;
        mockApi(() => new Promise((resolve) => { come = resolve; }));
        renderContent();
        expect(StyleSheet.flatten(screen.getByTestId('business-panel-loading').props.style).height).toBe(76);
        expect(height()).toBe(76);
        await act(async () => { come(sAnswer('br-1', [])); });
        expect(await screen.findByTestId('business-panel-none', {}, { timeout: 5000 })).toBeTruthy();
        expect(height()).toBe(76);
    });

    test('a closed branch: the top and the panel say until when and why, not an empty day', async () => {
        const answer = sAnswer('br-1', []);
        const closure = { until: TOMORROW, note: 'Ремонт' };
        mockApi(() => ({ ...answer, data: { ...answer.data, businesses: answer.data.businesses.map((biz) => ({ ...biz, branches: biz.branches.map((branch) => ({ ...branch, hours: [], closure })) })) } }));
        renderContent();
        const panel = await screen.findByTestId('business-panel-none', {}, { timeout: 5000 });
        expect(JSON.stringify(panel.props.children)).toMatch(/Филиал закрыт по .+ включительно\. Ремонт/);
        expect(screen.getAllByText(/Филиал закрыт по/).length).toBeGreaterThan(1);
        expect(screen.queryByText(/Сегодня мест нет|Сегодня выходной/)).toBeNull();
    });

    test('a business without branches cannot be booked', () => {
        renderContent({ data: { ...data, branches: [] } });
        expect(screen.queryByText('Выбрать время')).toBeNull();
        expect(screen.getByText('Здесь пока нельзя записаться онлайн. Загляните позже.')).toBeTruthy();
    });

    test('a business nobody can book yet shows a calm state (package 3)', () => {
        renderContent({ data: { ...data, branches: [], services: [], staff: [], promotions: [], bookable: false } });
        expect(screen.getByTestId('business-page-not-ready')).toBeTruthy();
        expect(screen.getByText(ru('discovery.business.notReady.title'))).toBeTruthy();
        expect(screen.getByText(ru('discovery.business.notReady.contactsHint'))).toBeTruthy();
    });

    test('the description is «О нас» with its tab; the cover opens full-screen', () => {
        const cover = 'https://db.test/storage/v1/object/public/covers/biz-1.jpg';
        renderContent({ data: { ...data, business: { ...data.business, description: 'Уютный салон в центре', cover_url: cover } } });
        expect(screen.getByTestId('business-description').props.children).toBe('Уютный салон в центре');
        expect(screen.getByTestId('business-tab-about')).toBeTruthy();
        fireEvent.press(screen.getByLabelText('Фото заведения'));
        expect(screen.getByTestId('business-photo')).toBeTruthy();
        expect(JSON.stringify(screen.toJSON())).toContain(cover);
    });

    test('Kyrgyz: panel and summary bar copy', async () => {
        renderContent();
        await screen.findByText('Свободно 10:00–11:00', {}, { timeout: 5000 });
        const ky = createTranslate('ky');
        expect(ky('discovery.salon.chooseTime')).toBe('Убакыт тандоо');
        expect(ky('discovery.salon.panel.pickHint')).toBe('Кызматтарды тандаңыз — так убакытты көрсөтөбүз');
    });
});

describe('BusinessScreen', () => {
    test('R12: an owner reading every row of the business sees only what clients see', async () => {
        mockSupabase({ page: { ...data, promotions: [
            ...data.promotions,
            { ...data.promotions[0], id: 'p-old', valid_to: '2020-01-31' },
            { ...data.promotions[0], id: 'p-future', valid_from: '2099-01-01' },
            { ...data.promotions[0], id: 'p-bday', promotion_type: 'birthday_discount' },
        ] } });
        const page = await fetchBusinessPage('salon');
        expect(page?.promotions.map((promotion) => promotion.id)).toEqual(['p-1']);
        mockSupabase();
    });
    test('reads the public tables like the web page and passes the choice to the flow', async () => {
        const page = await fetchBusinessPage('salon');
        expect(page?.business.id).toBe('biz-1');
        expect(page?.promotions).toHaveLength(1);
        expect(page?.bookable).toBe(true);
        expect(supabase.rpc).toHaveBeenCalledWith('business_is_bookable', { p_biz_id: 'biz-1' });
        const mockedFrom = supabase.from as jest.Mock;
        expect(mockedFrom.mock.calls.map(([name]) => name)).toEqual(['businesses', 'branches', 'services', 'staff', 'services', 'branch_promotions']);
        expect(mockedFrom.mock.results[0].value.select).toHaveBeenCalledWith(expect.stringContaining('logo_url,cover_url'));
        // The specialty of each service is a separate read that never fails the page.
        expect(mockedFrom.mock.results[4].value.select).toHaveBeenCalledWith('id,specialty:specialties(slug)');

        mockRouteParams = { slug: 'salon', previewName: 'Salon Aru', branch: 'br-1', day: TOMORROW };
        render(
            <QueryClientProvider client={createTestQueryClient()}>
                <BusinessScreen />
            </QueryClientProvider>,
        );
        fireEvent.press(await screen.findByTestId('business-service-s-1', {}, { timeout: 5000 }));
        fireEvent.press(screen.getByText('Выбрать время'));
        expect(mockNavigate).toHaveBeenCalledWith('Booking', { slug: 'salon', previewName: 'Salon Aru', branch: 'br-1', service: ['s-1'], day: TOMORROW });
    });

    test('the name known from the list is there while the page is loading (W-009)', async () => {
        const opened = (params: Record<string, unknown>) => {
            mockRouteParams = params;
            return render(
                <QueryClientProvider client={createTestQueryClient()}>
                    <BusinessScreen />
                </QueryClientProvider>,
            );
        };
        const fromList = opened({ slug: 'salon', previewName: 'Salon Aru' });
        expect(within(screen.getByTestId('business-page-loading')).getByText('Salon Aru')).toBeTruthy();
        expect(await screen.findByTestId('business-identity', {}, { timeout: 5000 })).toBeTruthy();
        fromList.unmount();

        opened({ slug: 'salon' });
        expect(within(screen.getByTestId('business-page-loading')).queryByText('Salon Aru')).toBeNull();
        expect(await screen.findByTestId('business-identity', {}, { timeout: 5000 })).toBeTruthy();
    });

    describe('the booking chat', () => {
        const CHAT = '/api/public/salons/salon/assistant';
        /** The answers about the chat; everything else as usual. */
        const answerChat = (answer: (endpoint: string) => unknown) => {
            const base = api.getMockImplementation()!;
            api.mockImplementation(async (endpoint: string, options?: unknown) => (endpoint.startsWith(CHAT) ? await answer(endpoint) as never : base(endpoint, options as never)));
        };
        const open = () => render(
            <QueryClientProvider client={createTestQueryClient()}>
                <NavigationSessionProvider value={{ session: { user: { id: 'client-1' } } as never, hasSession: true }}>
                    <BusinessScreen />
                </NavigationSessionProvider>
            </QueryClientProvider>,
        );
        /** The two blocks from the top of the page down. */
        const order = () => screen.getAllByTestId(/^(client-chat-entry|business-services)$/).map((block) => block.props.testID);
        const ON = { ok: true, enabled: true, viewer: 'a1b2c3d4e5f6a1b2c3d4e5f6' };

        test('is asked about beside the data of the page and stands above the services from the beginning (B-128)', async () => {
            answerChat(() => ON);
            open();
            // Before the data of the page has come.
            expect(screen.getByTestId('business-page-loading')).toBeTruthy();
            expect(api.mock.calls.filter(([endpoint]) => endpoint === CHAT)).toHaveLength(1);
            await screen.findByTestId('business-identity', {}, { timeout: 5000 });
            expect(order()).toEqual(['client-chat-entry', 'business-services']);
            expect(api.mock.calls.filter(([endpoint]) => endpoint === CHAT)).toHaveLength(1);
        });

        test('known only after the page was drawn, it comes below the services and moves nothing', async () => {
            let say: (value: unknown) => void = () => undefined;
            answerChat(() => new Promise((resolve) => { say = resolve; }));
            open();
            await screen.findByTestId('business-identity', {}, { timeout: 5000 });
            expect(screen.queryByTestId('client-chat-entry')).toBeNull();
            await act(async () => { say(ON); });
            await screen.findByTestId('client-chat-entry');
            expect(order()).toEqual(['business-services', 'client-chat-entry']);
        });

        test('the first question about it failed, the next one did not: below the services, too', async () => {
            let asked = 0;
            answerChat(() => {
                asked += 1;
                if (asked === 1) throw new Error('Network request failed');
                return ON;
            });
            open();
            await screen.findByTestId('client-chat-entry', {}, { timeout: 5000 });
            expect(asked).toBe(2);
            expect(order()).toEqual(['business-services', 'client-chat-entry']);
        });

        test('«Вам ответили в чате» opens the conversation, not only the page (B-129)', async () => {
            const thread = { id: 't1', status: 'open', unread: true, messages: [{ id: 1, author: 'staff', text: 'Ждём вас в 18:00', at: '2026-12-20T06:00:00Z', before_call: false }] };
            answerChat((endpoint) => (endpoint === CHAT ? { ...ON, staff_chat: { enabled: true, open: true } } : { ok: true, thread }));
            mockRouteParams = { slug: 'salon', chat: 'staff' };
            open();
            expect(await screen.findByText('Ждём вас в 18:00', {}, { timeout: 5000 })).toBeTruthy();
            // Taken off the page, so that the next notice works on it, too.
            expect(mockSetParams).toHaveBeenCalledWith({ chat: undefined });
        });
    });

    test('a failed specialty read keeps the page; every service then sits under one list', async () => {
        const base = supabase.from as jest.Mock;
        const original = base.getMockImplementation()!;
        let servicesCalls = 0;
        base.mockImplementation((name: string) => {
            if (name === 'services' && ++servicesCalls === 2) return chain({ data: null, error: { message: 'column does not exist' } });
            return original(name);
        });
        const page = await fetchBusinessPage('salon');
        expect(page?.services.every((item) => item.specialty === null)).toBe(true);
    });

    test('a business nobody can book opens the calm state', async () => {
        (supabase.rpc as jest.Mock).mockImplementation(async () => ({ data: false, error: null }));
        render(
            <QueryClientProvider client={createTestQueryClient()}>
                <BusinessScreen />
            </QueryClientProvider>,
        );
        expect(await screen.findByText('Онлайн-запись здесь ещё не открыта', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByText('Выбрать время')).toBeNull();
    });

    test('an unknown slug shows the not-found state', async () => {
        (supabase.from as jest.Mock).mockImplementation(() => chain({ data: null, error: null }));
        render(
            <QueryClientProvider client={createTestQueryClient()}>
                <BusinessScreen />
            </QueryClientProvider>,
        );
        expect(await screen.findByText('Заведение не найдено')).toBeTruthy();
        fireEvent.press(screen.getByText('Вернуться в каталог'));
        expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Home' });
    });
});
