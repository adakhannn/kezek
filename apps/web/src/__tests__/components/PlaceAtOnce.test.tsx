/** @jest-environment jsdom */
/** The page of a place that waits for nobody (W-009): it begins as the place was last known and goes over to the present answer. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Component, type ComponentProps, type ReactNode } from 'react';

import { ru } from '@/app/_components/i18n/dictionaries';
import { PlaceAtOnce, type PresentPlace } from '@/app/b/[slug]/PlaceAtOnce';
import type { PublicBusinessPageData } from '@/lib/publicBusinessPageData';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru: words } = jest.requireActual('@/app/_components/i18n/dictionaries');
    return { useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => words[key] ?? fallback ?? key }) };
});
jest.mock('@/lib/supabaseClient', () => ({ supabase: { from: jest.fn() } }));
const mockRouter = { refresh: jest.fn() };
jest.mock('next/navigation', () => ({ ...jest.requireActual('next/navigation'), useRouter: () => mockRouter }));
jest.mock('@/app/b/[slug]/queue/WalkInQueueBlock', () => ({ WalkInQueueBlock: () => null }));
jest.mock('@/app/b/[slug]/chat/ClientBookingChat', () => ({ ClientBookingChat: () => null }));
jest.mock('@/app/b/[slug]/hooks/useBookingWindowLocations', () => ({
    useBookingWindowLocations: () => ({ answer: { locations: [], complete: true }, loading: false }),
}));

const cut = { id: 'cut', branch_id: 'branch-1', name_ru: 'Стрижка', duration_min: 30, price_from: 700, price_to: 700, specialty: 'hair' };
const beard = { ...cut, id: 'beard', name_ru: 'Борода', price_from: 300, price_to: 300 };
const discount = { id: 'promo', branch_id: 'branch-1', promotion_type: 'first_visit_discount', title_ru: null, params: { discount_percent: 10 } };
const place = (changes: Record<string, unknown> = {}) => ({
    biz: { id: 'biz-1', slug: 'salon', name: 'Салон', tz: 'Asia/Bishkek', address: '', phones: [], review_avg: 4.8, review_count: 12, cover_url: null },
    branches: [{ id: 'branch-1', name: 'Центр', address: 'Ленина 5', review_avg: null, review_count: 0 }],
    services: [cut],
    staff: [{ id: 'aigul', branch_id: 'branch-1', full_name: 'Айгуль', review_avg: null, review_count: 0, service_ids: ['cut'] }],
    promotions: [discount],
    bookable: true,
    ...changes,
}) as never as PublicBusinessPageData;
const week = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [day, [{ start: '09:00', end: '20:00' }]]));
const present = (changes: Record<string, unknown> = {}): PresentPlace => ({ data: place(changes), hours: { 'branch-1': week }, closures: {} });

class Boundary extends Component<{ children: ReactNode }, { digest?: string }> {
    state: { digest?: string } = {};
    static getDerivedStateFromError(error: { digest?: string }) { return { digest: error.digest }; }
    render() { return this.state.digest ? <p>{this.state.digest}</p> : this.props.children; }
}

const client = new QueryClient();

const link = { branch: null, specialty: null, day: null, staff: null, services: [] };
type Opened = Partial<ComponentProps<typeof PlaceAtOnce>> & Pick<ComponentProps<typeof PlaceAtOnce>, 'present'>;

/** Opens the page; what it returns draws it again, as a refresh does. */
async function open(props: Opened) {
    const drawn = (page: Opened) => <QueryClientProvider client={client}><Boundary><PlaceAtOnce last={null} params={link} {...page} /></Boundary></QueryClientProvider>;
    let view!: ReturnType<typeof render>;
    await act(async () => { view = render(drawn(props)); });
    return (page: Opened) => act(async () => { view.rerender(drawn(page)); });
}
function later() {
    let come!: (page: PresentPlace | null) => void;
    const promise = new Promise<PresentPlace | null>((resolve) => { come = resolve; });
    return { promise, come: (page: PresentPlace | null) => act(async () => { come(page); await promise; }) };
}
/** Awaited, as whatever is pressed while the answer is on its way: an act that is not loses the drawing behind it. */
const press = (element: HTMLElement) => act(async () => { fireEvent.click(element); });
const row = (name: string) => screen.getByRole('checkbox', { name: new RegExp(`^${name}`) });
const bars = () => document.querySelectorAll('[data-testid="services-section"] .kz-skeleton').length;

beforeEach(() => {
    // Noon of a Thursday in Osh.
    jest.useFakeTimers({ now: new Date('2026-12-31T06:00:00Z'), doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'queueMicrotask', 'nextTick'] });
    global.fetch = jest.fn(() => new Promise(() => {})) as never;
});
afterEach(() => {
    client.clear();
    jest.useRealTimers();
});

it('begins as the place was last known, without the prices, the promotion and the hours', async () => {
    await open({ present: later().promise, last: place() });
    expect(screen.getByRole('heading', { level: 1, name: 'Салон' })).toBeTruthy();
    expect(screen.getByTestId('review-rating').textContent).toContain('4.8');
    expect(screen.getByRole('button', { name: 'Показать услуги мастера Айгуль' })).toBeTruthy();
    // The row is read out without a price, and a bar hangs in its place.
    expect(screen.getByRole('checkbox', { name: 'Стрижка, 30 мин' })).toBeTruthy();
    expect(bars()).toBe(1);
    expect(document.body.textContent).not.toMatch(/700|сом|Скидка|Открыто|09:00/);
    expect(screen.queryByTestId('promotions-section')).toBeNull();
    expect(screen.queryByTestId('salon-opening')).toBeNull();
    expect(screen.queryByTestId('branch-hours')).toBeNull();
    // What is chosen meanwhile can be booked; its sum is not told yet.
    await press(row('Стрижка'));
    expect(screen.getByTestId('choose-time').getAttribute('href')).toContain('/b/salon/booking?branch=branch-1&service=cut');
    expect(screen.getByTestId('summary-bar').textContent).toContain('1 услуга');
    expect(screen.getByTestId('summary-bar').textContent).not.toContain('·');
});

it('goes over to the present answer in the same page: what is chosen stays and nothing is drawn anew', async () => {
    const { promise, come } = later();
    await open({ present: promise, last: place() });
    const before = row('Стрижка');
    await press(before);
    await come(present({
        services: [{ ...cut, price_from: 800, price_to: 800 }, beard],
        staff: [{ id: 'aigul', branch_id: 'branch-1', full_name: 'Айгуль', review_avg: null, review_count: 0, service_ids: ['cut', 'beard'] }],
        promotions: [{ ...discount, params: { discount_percent: 15 } }],
    }));
    expect(row('Стрижка')).toBe(before);
    expect(before.getAttribute('aria-checked')).toBe('true');
    expect(before.getAttribute('aria-label')).toBe('Стрижка, 30 мин, 800 сом');
    // What the master does is taken from the present answer too.
    expect(row('Борода').getAttribute('aria-label')).toBe('Борода, 30 мин, 300 сом');
    expect(bars()).toBe(0);
    expect(screen.getByTestId('summary-bar').textContent).toContain('1 услуга · 800 сом');
    expect(screen.getByTestId('promotions-section').textContent).toContain('Скидка 15% на первый визит');
    expect(screen.getByTestId('salon-opening').textContent).toBe('Открыто до 20:00');
    expect(within(screen.getByTestId('branch-row')).getByTestId('branch-hours').textContent).toContain('09:00–20:00');
});

it('a branch that has closed since then gives way to one that is there', async () => {
    const { promise, come } = later();
    const branches = [{ id: 'branch-0', name: 'Арал', address: '', review_avg: null, review_count: 0 }, place().branches[0]];
    await open({ present: promise, last: place({ branches, services: [{ ...cut, id: 'old', branch_id: 'branch-0' }, cut] }) });
    expect(screen.getByRole('radio', { name: 'Арал' }).getAttribute('aria-checked')).toBe('true');
    await come(present());
    expect(screen.queryByRole('radio', { name: 'Арал' })).toBeNull();
    expect(row('Стрижка').getAttribute('aria-label')).toBe('Стрижка, 30 мин, 700 сом');
});

it('the link of a master who has moved meanwhile opens the branch where they work now; what is ticked by then holds its branch', async () => {
    const south = { ...place().branches[0], id: 'branch-2', name: 'Юг' };
    const bakyt = { id: '00000000-0000-4000-8000-0000bakyt001', branch_id: 'branch-1', full_name: 'Бакыт', review_avg: null, review_count: 0, service_ids: ['cut'] };
    const before = { branches: [...place().branches, south], services: [cut, { ...cut, id: 'cut-2', branch_id: 'branch-2' }], staff: [...place().staff, bakyt] };
    const moved = { ...before, staff: [...place().staff, { ...bakyt, branch_id: 'branch-2', service_ids: ['cut-2'] }] };
    const at = (name: string) => screen.getByRole('radio', { name }).getAttribute('aria-checked');
    const params = { ...link, staff: 'bakyt001' };

    const first = later();
    await open({ present: first.promise, last: place(before), params });
    expect(at('Центр')).toBe('true');
    expect(screen.getByTestId('master-filter-chip').textContent).toContain('Бакыт');
    await first.come(present(moved));
    expect(at('Юг')).toBe('true');
    expect(screen.getByTestId('master-filter-chip').textContent).toContain('Бакыт');
    await press(row('Стрижка'));
    expect(screen.getByTestId('choose-time').getAttribute('href')).toMatch(/branch=branch-2&service=cut-2&staff=00000000-0000-4000-8000-0000bakyt001/);

    cleanup();
    const second = later();
    await open({ present: second.promise, last: place(before), params });
    await press(row('Стрижка'));
    await second.come(present(moved));
    expect(at('Центр')).toBe('true');
    expect(row('Стрижка').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('choose-time').getAttribute('href')).toContain('branch=branch-1&service=cut');
});

it('a connection that breaks before the answer leaves the page as it began, and it works on; the next answer ends the beginning', async () => {
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    let fail!: (reason: Error) => void;
    const broken = new Promise<PresentPlace | null>((_, reject) => { fail = reject; });
    const again = await open({ present: broken, last: place() });
    await act(async () => { fail(new Error('Connection closed.')); await broken.catch(() => undefined); });
    quiet.mockRestore();
    expect(bars()).toBe(1);
    await press(row('Стрижка'));
    expect(screen.getByTestId('choose-time').getAttribute('href')).toContain('/b/salon/booking?branch=branch-1&service=cut');

    // On the network again the page asks anew by itself, and only as long as something waits.
    expect(mockRouter.refresh).not.toHaveBeenCalled();
    const onlineAgain = () => act(async () => { window.dispatchEvent(new Event('online')); });
    await onlineAgain();
    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
    await again({ present: present() });
    await onlineAgain();
    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
    expect(row('Стрижка').getAttribute('aria-label')).toBe('Стрижка, 30 мин, 700 сом');
    expect(row('Стрижка').getAttribute('aria-checked')).toBe('true');
    // A later refresh whose answer is on its way does not bring the beginning back.
    await again({ present: later().promise, last: place({ services: [{ ...cut, price_from: 1, price_to: 1 }] }) });
    expect(row('Стрижка').getAttribute('aria-label')).toBe('Стрижка, 30 мин, 700 сом');
});

it('a place nobody can book any more says so, and its owner is shown the way', async () => {
    const { promise, come } = later();
    await open({ present: promise, last: place() });
    await come({ ...present({ bookable: false }), isManager: true });
    expect(screen.getByTestId('business-not-ready')).toBeTruthy();
    expect(screen.getByRole('link', { name: ru['business.notReady.ownerAction'] })).toBeTruthy();
    expect(screen.queryByTestId('services-section')).toBeNull();
});

it('a place that is gone is the page «not found»', async () => {
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { promise, come } = later();
    await open({ present: promise, last: place() });
    await come(null);
    quiet.mockRestore();
    expect(screen.getByText('NEXT_HTTP_ERROR_FALLBACK;404')).toBeTruthy();
});

it('with the present answer at hand nothing waits', async () => {
    await open({ present: present() });
    expect(screen.getByRole('checkbox', { name: 'Стрижка, 30 мин, 700 сом' })).toBeTruthy();
    expect(screen.getByTestId('salon-opening').textContent).toBe('Открыто до 20:00');
    expect(bars()).toBe(0);
});
