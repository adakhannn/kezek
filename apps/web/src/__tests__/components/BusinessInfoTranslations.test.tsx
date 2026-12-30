/** @jest-environment jsdom */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { homeToday } from '@/app/_components/home/homeModel';
import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import BusinessInfo, { branchRouteHref } from '@/app/b/[slug]/BusinessInfo';
import { useServiceStaff } from '@/app/b/[slug]/hooks/useBookingData';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/lib/supabaseClient', () => ({ supabase: { from: jest.fn() } }));
jest.mock('@/components/business/PublicContactActions', () => ({ PublicContactActions: () => null }));
jest.mock('@/app/b/[slug]/queue/WalkInQueueBlock', () => ({ WalkInQueueBlock: () => null }));
jest.mock('@/app/b/[slug]/hooks/useBookingData', () => ({ useServiceStaff: jest.fn() }));
jest.mock('@/app/b/[slug]/hooks/useBookingWindowLocations', () => ({
    useBookingWindowLocations: () => ({ answer: { locations: [], complete: true }, loading: false }),
}));

const fixture = {
    biz: { id: 'biz-1', slug: 'fixture-business', name: 'Fixture business', address: '', phones: [], review_avg: null, review_count: 0, cover_url: null },
    branches: [{ id: 'branch-1', name: 'Fixture branch', address: 'Fixture address', review_avg: null, review_count: 0,
        directory_links: { google_maps: 'https://example.test/google', yandex_maps: 'https://example.test/yandex' } }],
    services: [
        { id: 'service-1', branch_id: 'branch-1', name_ru: 'Fixture RU', name_ky: 'Fixture KY', name_en: 'Fixture EN', duration_min: 30, price_from: 150, price_to: 275, specialty: 'hair' },
        { id: 'service-2', branch_id: 'branch-1', name_ru: 'Борода', name_ky: 'Сакал', name_en: 'Beard', duration_min: 20, price_from: 300, price_to: 300, specialty: 'barber' },
        { id: 'service-3', branch_id: 'branch-1', name_ru: 'Маникюр', name_ky: 'Маникюр', name_en: 'Manicure', duration_min: 60, price_from: 900, price_to: 900, specialty: 'nails' },
    ],
    staff: [
        { id: 'staff-1', branch_id: 'branch-1', full_name: 'Fixture staff', review_avg: null, review_count: 0 },
        { id: 'staff-2', branch_id: 'branch-1', full_name: 'Nail master', review_avg: null, review_count: 0 },
    ],
} as never as Parameters<typeof BusinessInfo>[0]['data'];
const links = [
    { service_id: 'service-1', staff_id: 'staff-1', is_active: true },
    { service_id: 'service-2', staff_id: 'staff-1', is_active: true },
    { service_id: 'service-3', staff_id: 'staff-2', is_active: true },
];

const dictionaries = { ru, ky, en };
function setLanguage(locale: keyof typeof dictionaries) {
    const dictionary = dictionaries[locale] as Record<string, string>;
    const t = jest.fn((key: string, fallback?: string) => dictionary[key] ?? fallback ?? key);
    (useLanguage as jest.Mock).mockReturnValue({ locale, t });
    return t;
}

type BranchAnswer = { mask: string; freeCount: number; nearest: { day: string; startAt: string } | null; status?: 'ok' | 'unavailable' };
let answer: BranchAnswer | 'fail';
const requests: string[] = [];

function availabilityBody(url: string) {
    const params = new URL(url, 'http://localhost').searchParams;
    const day = params.get('day') as string;
    if (answer === 'fail') return { ok: false, status: 503, json: async () => ({ ok: false }) };
    const branch = answer.status === 'unavailable'
        ? { branchId: params.get('branch'), status: 'unavailable', hours: [], window: { start: '09:00', end: '13:00' } }
        : { branchId: params.get('branch'), status: 'ok', hours: [], window: { start: '09:00', end: '13:00' }, cellMin: 30, ...answer };
    return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, data: { day, generatedAt: '', businesses: [{ bizId: 'biz-1', tz: 'Asia/Bishkek', hasPromotion: false, nearest: null, branches: [branch] }] } }),
    };
}

beforeEach(() => {
    jest.useRealTimers();
    requests.length = 0;
    answer = { mask: '00110000', freeCount: 3, nearest: null };
    (useServiceStaff as jest.Mock).mockReturnValue({ data: links });
    global.fetch = jest.fn((url: string) => {
        // The booking chat status check (AI v3) is not part of the availability flow under test.
        if (url.includes('/assistant')) return Promise.resolve({ ok: true, json: async () => ({ ok: true, enabled: false }) });
        requests.push(url);
        return Promise.resolve(availabilityBody(url));
    }) as never;
});

function rowOf(name: RegExp | string) {
    return screen.getByRole('checkbox', { name: typeof name === 'string' ? new RegExp(`^${name}`) : name });
}

describe('salon page (direction C §5.2)', () => {
    it('stays at its branch when the language is changed, whichever name comes first in that alphabet', () => {
        const branches = [['branch-1', 'Центр'], ['branch-2', 'Osh Mall']].map(([id, name]) => ({ ...fixture.branches[0], id, name }));
        const services = [...fixture.services, { ...fixture.services[0], id: 'service-4', branch_id: 'branch-2' }];
        const page = <BusinessInfo data={{ ...fixture, branches, services }} />;
        // (In English the page writes the name of a branch in Latin letters.)
        const atCentre = () => screen.getByRole('radio', { name: /^(Центр|Tsentr)$/ }).getAttribute('aria-checked');
        setLanguage('ru');
        const { rerender, unmount } = render(page);
        expect(atCentre()).toBe('true');
        setLanguage('en');
        rerender(<BusinessInfo data={{ ...fixture, branches, services }} />);
        expect(atCentre()).toBe('true');
        // Opened in English, it begins at the other one.
        unmount();
        render(page);
        expect(atCentre()).toBe('false');
    });

    it.each(['ru', 'ky', 'en'] as const)('does not invite booking without active branches in %s', (locale) => {
        setLanguage(locale);
        const dictionary = dictionaries[locale] as Record<string, string>;
        const { container } = render(<BusinessInfo data={{ ...fixture, branches: [], services: [], staff: [] }} />);
        expect(container.querySelectorAll('a[href*="/booking"]')).toHaveLength(0);
        expect(screen.getByRole('status').textContent).toBe(dictionary['booking.empty.noBranches']);
        expect(screen.getByRole('heading', { level: 1, name: 'Fixture business' })).toBeTruthy();
        expect(screen.queryByTestId('availability-panel')).toBeNull();
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it.each([
        ['ru', 'Fixture RU, 30 мин, 150–275 сом', '1 услуга · 150–275 сом', 'Выбрать время'],
        ['ky', 'Fixture KY, 30 мүн, 150–275 сом', '1 кызмат · 150–275 сом', 'Убакыт тандоо'],
        ['en', 'Fixture EN, 30 min, 150–275 som', '1 service · 150–275 som', 'Choose a time'],
    ] as const)('ticks a service and offers «Выбрать время» with branch and service (the flow opens on «Время») in %s', async (locale, rowLabel, summary, action) => {
        setLanguage(locale);
        render(<BusinessInfo data={fixture} />);
        expect(screen.queryByTestId('summary-bar')).toBeNull();
        const row = screen.getByRole('checkbox', { name: rowLabel });
        expect(row.getAttribute('aria-checked')).toBe('false');
        fireEvent.click(row);
        expect(row.getAttribute('aria-checked')).toBe('true');
        const bar = screen.getByTestId('summary-bar');
        expect(bar.textContent).toContain(summary);
        const link = within(bar).getByRole('link', { name: action });
        expect(link.getAttribute('href')).toMatch(/^\/b\/fixture-business\/booking\?branch=branch-1&service=service-1(&day=\d{4}-\d{2}-\d{2})?$/);
        // The same action in the desktop side card.
        expect(within(screen.getByTestId('selection-card')).getByRole('link', { name: action })).toBeTruthy();
        await waitFor(() => expect(requests.some((url) => url.includes('service=service-1'))).toBe(true));
    });

    it('a price that was not filled in is never «0 сом»', () => {
        setLanguage('ru');
        const [hair, beard, nails] = fixture.services;
        const services = [{ ...hair, price_from: 0, price_to: 0 }, { ...beard, price_from: 0, price_to: 700 }, nails];
        render(<BusinessInfo data={{ ...fixture, services }} />);
        expect(screen.getByRole('checkbox', { name: 'Fixture RU, 30 мин, Цена по запросу' })).toBeTruthy();
        expect(screen.getByRole('checkbox', { name: 'Борода, 20 мин, 700 сом' })).toBeTruthy();
    });

    it('dims a service no master can do together with the choice and says why', () => {
        setLanguage('ru');
        render(<BusinessInfo data={fixture} />);
        fireEvent.click(rowOf('Fixture RU'));
        const manicure = rowOf(/^Маникюр/);
        expect((manicure as HTMLButtonElement).disabled).toBe(true);
        expect(manicure.textContent).toContain('Нельзя совместить с выбранным');
        expect((rowOf(/^Борода/) as HTMLButtonElement).disabled).toBe(false);
        // Unticking the last service takes the bar away (after its slide-down).
        fireEvent.click(rowOf('Fixture RU'));
        expect(screen.getByTestId('summary-bar').getAttribute('data-state')).toBe('leaving');
    });

    it('groups services by specialty with the link specialty first', () => {
        setLanguage('ru');
        render(<BusinessInfo data={fixture} params={{ branch: null, specialty: 'nails', day: null, staff: null, services: [] }} />);
        const groups = screen.getAllByTestId('service-group').map((group) => group.getAttribute('data-specialty'));
        expect(groups).toEqual(['nails', 'hair', 'barber']);
        expect(screen.getByRole('heading', { name: 'Ногти' })).toBeTruthy();
    });

    it('a master card filters the services and «×» clears it', () => {
        setLanguage('ru');
        render(<BusinessInfo data={fixture} />);
        fireEvent.click(screen.getByRole('button', { name: 'Показать услуги мастера Nail master' }));
        expect(screen.getByTestId('master-filter-chip').textContent).toContain('Мастер: Nail master');
        expect(screen.getAllByRole('checkbox')).toHaveLength(1);
        fireEvent.click(rowOf(/^Маникюр/));
        expect(screen.getByTestId('choose-time').getAttribute('href')).toContain('staff=staff-2');
        fireEvent.click(screen.getByRole('button', { name: 'Убрать мастера' }));
        expect(screen.queryByTestId('master-filter-chip')).toBeNull();
        expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    });

    it('a master with nothing for the chosen side is shown with all they do, and the switch steps aside (B-109)', async () => {
        setLanguage('ru');
        const services = fixture.services.map((service) => ({ ...service, audience: service.id === 'service-3' ? 'women' : 'men' }));
        const data = { ...fixture, services } as typeof fixture;
        render(<BusinessInfo data={data} viewerAudience="men" params={{ branch: null, specialty: null, day: null, staff: 'staff-2', services: [] }} />);
        expect(rowOf(/^Маникюр/)).toBeTruthy();
        expect(screen.getAllByRole('checkbox')).toHaveLength(1);
        expect(screen.queryByText('У этого мастера нет услуг в этом филиале')).toBeNull();
        expect(screen.queryByTestId('audience-switch')).toBeNull();
        const asked = () => requests.filter((url) => url.startsWith('/api/public/availability'));
        await waitFor(() => expect(asked().at(-1)).toContain('staff=staff-2'));
        expect(asked().at(-1)).not.toContain('audience=');

        // A master who does something for men, and the whole salon: the choice works as always.
        fireEvent.click(screen.getByRole('button', { name: 'Показать услуги мастера Fixture staff' }));
        expect(screen.getByTestId('audience-switch')).toBeTruthy();
        expect(screen.getAllByRole('checkbox')).toHaveLength(2);
        fireEvent.click(screen.getByRole('button', { name: 'Убрать мастера' }));
        expect(screen.queryByRole('checkbox', { name: /^Маникюр/ })).toBeNull();
        await waitFor(() => expect(asked().at(-1)).toContain('audience=men'));
    });

    it('preticks services and the master from the link (back from «Время»)', () => {
        setLanguage('ru');
        render(<BusinessInfo data={fixture} params={{ branch: 'branch-1', specialty: null, day: null, staff: 'staff-1', services: ['service-1', 'service-2'] }} />);
        expect(rowOf('Fixture RU').getAttribute('aria-checked')).toBe('true');
        expect(rowOf(/^Борода/).getAttribute('aria-checked')).toBe('true');
        expect(screen.getByTestId('summary-bar').textContent).toContain('2 услуги · 450–575 сом');
    });

    it('a branch switch keeps the services that exist at the other branch', () => {
        setLanguage('ru');
        const data = {
            ...fixture,
            branches: [fixture.branches[0], { ...fixture.branches[0], id: 'branch-2', name: 'Second branch', address: 'Second street 2' }],
            services: [...fixture.services, { ...fixture.services[0], id: 'service-1b', branch_id: 'branch-2' }],
            staff: [...fixture.staff, { ...fixture.staff[0], id: 'staff-3', branch_id: 'branch-2', full_name: 'Second master' }],
        } as typeof fixture;
        (useServiceStaff as jest.Mock).mockReturnValue({ data: [...links, { service_id: 'service-1b', staff_id: 'staff-3', is_active: true }] });
        render(<BusinessInfo data={data} />);
        fireEvent.click(rowOf('Fixture RU'));
        fireEvent.click(screen.getByRole('radio', { name: 'Second branch' }));
        expect(screen.getByTestId('branch-switch-address').textContent).toContain('Second street 2');
        expect(screen.getAllByRole('checkbox')).toHaveLength(1);
        expect(rowOf('Fixture RU').getAttribute('aria-checked')).toBe('true');
        expect(screen.getByTestId('choose-time').getAttribute('href')).toContain('branch=branch-2&service=service-1b');
    });

    it('shows the free time of the day as a visible sentence, then «для выбранных услуг»', async () => {
        setLanguage('ru');
        render(<BusinessInfo data={fixture} />);
        expect(screen.getByTestId('availability-panel-loading')).toBeTruthy();
        expect(await screen.findByTestId('availability-text')).toHaveProperty('textContent', 'Свободно 10:00–11:00');
        expect(screen.getByTestId('availability-panel-scope').textContent).toBe('Все мастера');
        expect(screen.getByTestId('panel-pick-hint').textContent).toBe('Выберите услуги — покажем точное время');
        const availabilityUrl = `/api/public/availability?slug=fixture-business&day=${homeToday()}&branch=branch-1`;
        expect(requests.find((url) => url.startsWith('/api/public/availability'))).toBe(availabilityUrl);
        expect((global.fetch as jest.Mock).mock.calls.find(([url]) => url === availabilityUrl)?.[1]).toMatchObject({ credentials: 'omit' });
        fireEvent.click(rowOf('Fixture RU'));
        expect(screen.getByTestId('availability-panel-scope').textContent).toBe('для выбранных услуг');
        expect(screen.queryByTestId('panel-pick-hint')).toBeNull();
    });

    it('a branch or a master without services: one sentence, no «мест нет» and no «Выберите услуги»', async () => {
        setLanguage('ru');
        answer = { mask: '00000000', freeCount: 0, nearest: null };
        const elsewhere = { ...fixture, services: fixture.services.map((service) => ({ ...service, branch_id: 'branch-9' })) } as typeof fixture;
        const view = render(<BusinessInfo data={elsewhere} />);
        expect(screen.getByText('В этом филиале пока нет услуг для онлайн-записи')).toBeTruthy();
        expect(screen.queryByTestId('availability-panel-scope')).toBeNull();
        expect(screen.queryByTestId('panel-pick-hint')).toBeNull();
        view.unmount();

        (useServiceStaff as jest.Mock).mockReturnValue({ data: links.filter((link) => link.staff_id === 'staff-1') });
        render(<BusinessInfo data={fixture} />);
        expect(screen.getByTestId('availability-panel-scope').textContent).toBe('Все мастера');
        fireEvent.click(screen.getByRole('button', { name: 'Показать услуги мастера Nail master' }));
        expect(screen.getByText('У этого мастера нет услуг в этом филиале')).toBeTruthy();
        expect(screen.queryByTestId('availability-panel-scope')).toBeNull();
        // The way back: the master's chip over the empty list.
        fireEvent.click(screen.getByRole('button', { name: 'Убрать мастера' }));
        expect(screen.getByTestId('availability-panel-scope').textContent).toBe('Все мастера');
    });

    it('names the nearest time on a day without free time and moves the panel there', async () => {
        setLanguage('ru');
        const today = homeToday();
        const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
        answer = { mask: '00000000', freeCount: 0, nearest: { day: tomorrow, startAt: `${tomorrow}T04:00:00Z` } };
        render(<BusinessInfo data={fixture} />);
        const none = await screen.findByTestId('availability-panel-none');
        expect(none.textContent).toBe('Сегодня мест нет · ближайшее: завтра 10:00');
        answer = { mask: '11000000', freeCount: 2, nearest: { day: tomorrow, startAt: `${tomorrow}T03:00:00Z` } };
        fireEvent.click(screen.getByTestId('availability-panel-nearest'));
        expect(await screen.findByTestId('availability-text')).toHaveProperty('textContent', 'Свободно 09:00–10:00');
        expect(screen.getByText('Завтра')).toBeTruthy();
    });

    it('says when there is nothing in two weeks', async () => {
        setLanguage('ru');
        answer = { mask: '00000000', freeCount: 0, nearest: null };
        render(<BusinessInfo data={fixture} />);
        expect((await screen.findByTestId('availability-panel-none')).textContent).toBe('На 2 недели вперёд мест нет');
    });

    it.each([['fail'], ['unavailable']] as const)('a failed panel (%s) offers «Повторить» and never says «мест нет»; services still work', async (kind) => {
        setLanguage('ru');
        answer = kind === 'fail' ? 'fail' : { mask: '', freeCount: 0, nearest: null, status: 'unavailable' };
        render(<BusinessInfo data={fixture} />);
        expect((await screen.findByTestId('availability-panel-error')).textContent).toContain('Не удалось загрузить свободное время');
        expect(screen.queryByTestId('availability-panel-none')).toBeNull();
        fireEvent.click(rowOf('Fixture RU'));
        expect(screen.getByTestId('choose-time')).toBeTruthy();
        // The new choice asks again and fails again; «Повторить» asks once more.
        const error = await screen.findByTestId('availability-panel-error');
        answer = { mask: '00110000', freeCount: 3, nearest: null };
        await act(async () => {
            fireEvent.click(within(error).getByRole('button', { name: 'Повторить' }));
        });
        expect(await screen.findByTestId('availability-text')).toBeTruthy();
    });

    it('shows the opening line from the branch hours', () => {
        setLanguage('ru');
        jest.useFakeTimers({ now: new Date('2026-12-14T06:00:00Z'), doNotFake: ['setTimeout', 'clearTimeout'] });
        render(<BusinessInfo data={fixture} branchHours={{ 'branch-1': { 1: [{ start: '09:00', end: '20:00' }] } }} />);
        expect(screen.getByTestId('salon-opening').textContent).toBe('Открыто до 20:00');
    });

    it('lists the hours of the week under the branch with the closed dates, and the opening line leads there', () => {
        setLanguage('ru');
        // Monday, 14 December.
        jest.useFakeTimers({ now: new Date('2026-12-14T06:00:00Z'), doNotFake: ['setTimeout', 'clearTimeout'] });
        const day = [{ start: '09:00', end: '20:00' }];
        render(<BusinessInfo
            data={fixture}
            branchHours={{ 'branch-1': { 1: day, 2: day, 3: day, 4: day, 5: day, 6: [{ start: '10:00', end: '13:00' }, { start: '14:00', end: '18:00' }], 0: [] } }}
            closures={{ 'branch-1': [{ from: '2026-12-24', to: '2026-12-25', note: 'Переезд' }, { from: '2027-02-01', to: '2027-02-02', note: null }] }}
        />);
        const hours = screen.getByTestId('branch-hours');
        expect([...hours.querySelectorAll('dt')].map((item) => item.textContent)).toEqual(['Пн–Пт', 'Сб', 'Вс']);
        expect([...hours.querySelectorAll('dd')].map((item) => item.textContent)).toEqual(['09:00–20:00', '10:00–13:00, 14:00–18:00', 'выходной']);
        expect(hours.querySelector('dt')?.className).toContain('text-[var(--text-primary)]');
        expect(within(hours).getAllByTestId('branch-closed-ahead').map((item) => item.textContent)).toEqual(['Филиал закрыт 24 дек. – 25 дек. Переезд']);
        const scroll = jest.fn();
        document.getElementById('branches')!.scrollIntoView = scroll;
        fireEvent.click(screen.getByTestId('salon-opening'));
        expect(scroll).toHaveBeenCalledTimes(1);
    });

    it('says «Ежедневно» for a week without differences and nothing for a branch without hours', () => {
        setLanguage('ky');
        const day = [{ start: '09:00', end: '20:00' }];
        const { unmount } = render(<BusinessInfo data={fixture} branchHours={{ 'branch-1': Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((weekday) => [weekday, day])) }} />);
        expect(screen.getByTestId('branch-hours').textContent).toBe('Күн сайын09:00–20:00');
        unmount();
        render(<BusinessInfo data={fixture} />);
        expect(screen.queryByTestId('branch-hours')).toBeNull();
    });

    it('shows the review rating and the first promotion of the branch with «Все акции»', () => {
        setLanguage('ru');
        render(<BusinessInfo data={{
            ...fixture,
            biz: { ...fixture.biz, review_avg: 4.52, review_count: 12 },
            promotions: [
                { id: 'promo-1', branch_id: 'branch-1', promotion_type: 'first_visit_discount', title_ru: null, params: { discount_percent: 10 } },
                { id: 'promo-2', branch_id: 'branch-1', promotion_type: 'free_after_n_visits', title_ru: null, params: { visit_count: 5 } },
            ],
        }} />);
        const promotion = screen.getByTestId('promotions-section');
        expect(promotion.textContent).toContain('Скидка 10% на первый визит');
        expect(promotion.textContent).toContain('Все акции');
        expect(promotion.getAttribute('href')).toBe('/b/fixture-business/promotions');
        const rating = screen.getByTestId('review-rating').textContent ?? '';
        expect(rating).toContain('4.5');
        expect(rating).toContain('12 отзывов');
    });

    it.each(['ru', 'ky', 'en'] as const)('shows client copy only and «Новое» without reviews in %s', (locale) => {
        setLanguage(locale);
        const dictionary = dictionaries[locale] as Record<string, string>;
        render(<BusinessInfo data={fixture} />);
        expect(screen.queryByTestId('promotions-section')).toBeNull();
        expect(screen.queryByTestId('review-rating')).toBeNull();
        expect(screen.getByText(dictionary['business.page.newSalon'])).toBeTruthy();
    });

    it.each(['ru', 'ky', 'en'] as const)('has dictionary entries for every product label in %s', async (locale) => {
        const t = setLanguage(locale);
        render(<BusinessInfo data={{ ...fixture, biz: { ...fixture.biz, description: 'About text' } }} />);
        fireEvent.click(screen.getAllByRole('checkbox')[0]);
        await screen.findByTestId('availability-text');
        const productKeys = t.mock.calls.map(([key]) => key).filter((key) => /^(business|home|booking)\./.test(key));
        expect(productKeys.length).toBeGreaterThan(10);
        for (const key of productKeys) expect(dictionaries[locale][key as keyof typeof ru]).toEqual(expect.any(String));
    });

    it('anchor tabs list only the sections the page has', () => {
        setLanguage('ru');
        const view = render(<BusinessInfo data={fixture} />);
        const tabs = within(screen.getByTestId('salon-anchor-tabs')).getAllByRole('link').map((link) => link.textContent);
        expect(tabs).toEqual(['Услуги', 'Мастера', 'Филиалы']);
        view.rerender(<BusinessInfo data={{ ...fixture, biz: { ...fixture.biz, description: 'Text' } }} />);
        expect(within(screen.getByTestId('salon-anchor-tabs')).getAllByRole('link').map((link) => link.getAttribute('href')))
            .toEqual(['#services', '#masters', '#branches', '#about']);
    });

    it('keeps route and call links per branch', () => {
        setLanguage('en');
        render(<BusinessInfo data={fixture} />);
        expect(screen.getByRole('link', { name: 'Directions: Fixture branch' }).getAttribute('href')).toBe('https://example.test/google');
    });
});

describe('branchRouteHref', () => {
    it('prefers the salon directory link and falls back to a map search', () => {
        expect(branchRouteHref({ name: 'B', address: 'Addr', directory_links: { two_gis: 'https://2gis.test/x', google_maps: 'https://g.test' } } as never)).toBe('https://2gis.test/x');
        expect(branchRouteHref({ name: 'B', address: 'Osh, Lenina 1', directory_links: null } as never)).toContain(encodeURIComponent('Osh, Lenina 1'));
    });
});
