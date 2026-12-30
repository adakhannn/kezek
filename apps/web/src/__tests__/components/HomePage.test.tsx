/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { startTransition } from 'react';

import {
    AIGERIM, ALTYNAI, NOW, NUR, TIMES, TODAY, TOMORROW, WORLD, answer, boardOf, free, jsonAnswer, listOf, mockRequests, openAddress, place, router,
    type HomeWorld,
} from '@/__tests__/helpers/homePage';
import Home from '@/app/(home)/page';
import type { HomeFirst, HomeList, HomeTimes, HomeVisit } from '@/app/_components/home/homeModel';
import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { resolveViewerAudience } from '@/lib/clientAudience';
import { loadHomeBoard, loadHomeFacts, loadHomeKinds } from '@/lib/homeCatalog';
import { loadHomeViewer } from '@/lib/homeViewer';
import { getViewerAtHand } from '@/lib/viewerAtHand';
import { VISIT_AHEAD_COOKIE, rememberVisitAhead, visitAheadUntil } from '@/lib/viewerMemory';

// Home «Живые таблички» (docs/design/CLIENT_DESIGN_DIRECTION.md §3.2–§3.4, §5.1).
jest.mock('next/navigation', () => jest.requireActual('@/__tests__/helpers/homePage').navigation);
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/app/_components/i18n/server', () => ({ getServerLocale: jest.fn(), getT: jest.fn() }));
jest.mock('@/lib/analyticsTrackEvent', () => ({ HomeViewTracker: () => null }));
jest.mock('@/lib/clientAudience', () => ({ resolveViewerAudience: jest.fn() }));
jest.mock('@/lib/homeCatalog', () => ({ loadHomeBoard: jest.fn(), loadHomeFacts: jest.fn(), loadHomeKinds: jest.fn() }));
jest.mock('@/lib/homeViewer', () => ({ loadHomeViewer: jest.fn() }));
jest.mock('@/lib/viewerAtHand', () => ({ getViewerAtHand: jest.fn() }));

const NO_ROLES = { hasDashboard: false, hasStaff: false, hasAdministrator: false, hasCabinet: true, hasAdmin: false };
const ME = '11111111-1111-4111-8111-111111111111';
const signIn = (roles: Partial<typeof NO_ROLES> = {}) =>
    (getViewerAtHand as jest.Mock).mockResolvedValue({ viewer: { status: 'signed-in', userId: ME, accountLabel: 'А', reminder: null, roles: { ...NO_ROLES, ...roles } } });

function setupLocale(locale: 'ru' | 'ky' | 'en' = 'ru') {
    const dictionary = { ru, ky, en }[locale] as Record<string, string>;
    (useLanguage as jest.Mock).mockReturnValue({ locale, t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key });
    return dictionary;
}

beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: NOW, doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'] });
    setupLocale();
    mockRequests();
    (resolveViewerAudience as jest.Mock).mockResolvedValue({ audience: null, signedIn: false });
    (getViewerAtHand as jest.Mock).mockResolvedValue({ viewer: { status: 'anonymous' } });
    document.cookie = `${VISIT_AHEAD_COOKIE}=; path=/; max-age=0`;
});

afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

async function homeOf(filters: Record<string, string>, world: Partial<HomeWorld>) {
    const all = { ...WORLD, ...world };
    (loadHomeBoard as jest.Mock).mockImplementation(() => boardOf(all));
    (loadHomeKinds as jest.Mock).mockResolvedValue(all.kinds);
    (loadHomeFacts as jest.Mock).mockResolvedValue(all.facts);
    (loadHomeViewer as jest.Mock).mockReturnValue({ visit: Promise.resolve(all.visit), expected: Promise.resolve(all.expected), favorites: Promise.resolve(all.favorites) });
    return Home({ searchParams: Promise.resolve(filters) });
}

async function openHome(address = '/', world: Partial<HomeWorld> = {}) {
    const page = await homeOf(openAddress(address), world);
    let view!: ReturnType<typeof render>;
    await act(async () => { view = render(page); });
    return view;
}

const plates = () => screen.queryAllByTestId('salon-plate');
const names = () => plates().map((plate) => plate.getAttribute('data-salon'));
const timeOf = (slug: string) => within(plates().find((plate) => plate.getAttribute('data-salon') === slug)!).getByTestId('plate-time');
const day = (kind: 'today' | 'tomorrow' | 'other') => screen.getByTestId('day-switch').querySelector<HTMLButtonElement>(`[data-day="${kind}"]`)!;
const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });

function later<T>() {
    let come: (value: T) => void = () => {};
    const promise = new Promise<T>((resolve) => { come = resolve; });
    return { promise, come: (value: T) => act(async () => { come(value); await promise; }) };
}

describe('the plates', () => {
    it.each(['ru', 'ky', 'en'] as const)('%s: the nearest free time first; «Записаться» today, the day in words later', async (locale) => {
        const words = setupLocale(locale);
        await openHome();

        expect(names()).toEqual(['aig', 'nur', 'alt']);
        const [today, tomorrow, friday] = plates();
        expect(today.getAttribute('href')).toBe('/b/aig?branch=aig-b&d=2026-12-08');
        expect(timeOf('aig').textContent).toBe(`${words['home.plate.from'].replace('{time}', '16:15')}${words['home.plate.book']}`);
        expect(within(today).getByTestId('plate-promo').textContent).toBe(words['home.row.promo']);
        // The whole plate is one link and says everything in one sentence.
        const spoken = today.querySelector('.sr-only')?.textContent ?? '';
        for (const part of ['Айгерим Бьюти', '★ 4.8', 'улица Ленина, 205', words['home.row.nearestA11y'].replace('{when}', `${words['home.row.today']} 16:15`)]) {
            expect(spoken).toContain(part);
        }
        expect(timeOf('nur').textContent).toBe(`14:00${words['home.row.tomorrow']}`);
        // A time on another day leads to that day.
        expect(tomorrow.getAttribute('href')).toBe('/b/nur?branch=nur-b&d=2026-12-09');
        expect(friday.getAttribute('href')).toBe('/b/alt?branch=alt-b&d=2026-12-11');
        // The browser asks nothing: the page brought the times.
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('says what a place does in the language of the page', async () => {
        setupLocale('en');
        await openHome('/', { list: listOf(AIGERIM), times: { availability: TIMES, queues: [] } });
        expect(plates()[0].textContent).toContain('Manicure and pedicure');
        expect(plates()[0].textContent).not.toContain('Маникюр');
    });

    it('hang before their times do, and the page stands before the list', async () => {
        const list = later<HomeList>();
        const times = later<HomeTimes>();
        await openHome('/', { list: list.promise, times: times.promise });
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(ru['home.title']);
        expect(screen.getByTestId('home-search')).toBeTruthy();
        expect(screen.getByTestId('home-loading')).toBeTruthy();

        await list.come(WORLD.list as HomeList);
        expect(screen.queryByTestId('home-loading')).toBeNull();
        expect(names()).toEqual(['alt', 'aig', 'nur']);
        expect(timeOf('aig').getAttribute('data-kind')).toBe('loading');
        expect(plates()[0].getAttribute('href')).toBe('/b/alt?branch=alt-b&d=2026-12-08');

        await times.come(WORLD.times as HomeTimes);
        expect(names()).toEqual(['aig', 'nur', 'alt']);
        expect(timeOf('aig').getAttribute('data-kind')).toBe('free');
    });

    it('times nobody could read: asked once more by the browser, then every place without a time and never «Нет мест»', async () => {
        const fetchMock = mockRequests({ '/api/public/availability': () => jsonAnswer(503, { ok: false }) });
        await openHome('/', { times: { availability: null, queues: [] } });

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledWith('/api/public/availability?day=2026-12-08&biz=aig%2Calt%2Cnur', expect.objectContaining({ credentials: 'omit' }));
        expect(names()).toEqual(['alt', 'aig', 'nur']);
        for (const slug of names()) expect(timeOf(slug!).textContent).toBe(ru['home.plate.book']);
        expect(screen.queryByTestId('home-note')).toBeNull();
    });

    it('«Нет мест на 2 недели» comes last and only when it is known', async () => {
        await openHome('/', { times: { availability: answer([free('aig', null), free('nur', null, { failed: true }), free('alt', '2026-12-11T03:00:00Z')]), queues: [] } });
        expect(names()).toEqual(['alt', 'nur', 'aig']);
        expect(timeOf('aig').textContent).toBe(ru['home.row.noTime']);
        expect(timeOf('nur').getAttribute('data-kind')).toBe('unknown');
    });

    it('«Живая очередь» while people are taken from it, and not for a day chosen ahead', async () => {
        await openHome();
        expect(within(plates()[2]).getByTestId('plate-queue').textContent).toBe(ru['home.plate.queue']);
        expect(screen.getAllByTestId('plate-queue')).toHaveLength(1);

        mockRequests({ '/api/public/availability': () => jsonAnswer(200, { ok: true, data: answer(TIMES.businesses, TOMORROW) }) });
        await act(async () => { fireEvent.click(day('tomorrow')); });
        expect(screen.queryByTestId('plate-queue')).toBeNull();
    });

    it('the client\'s favorites come first', async () => {
        await openHome('/', { favorites: ['alt-b'] });
        expect(names()).toEqual(['alt', 'aig', 'nur']);
    });

    it('a logo that does not load gives way to the picture of the kind', async () => {
        await openHome('/', { list: listOf({ ...AIGERIM, logo_url: 'https://test.supabase.co/storage/v1/object/public/a.png' }) });
        const picture = plates()[0].querySelector('img')!;
        fireEvent.error(picture);
        expect(plates()[0].querySelector('img')).toBeNull();
        expect(plates()[0].querySelector('svg')).toBeTruthy();
    });

    it('a logo that failed before the page came alive gives way too', async () => {
        const complete = jest.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
        await openHome('/', { list: listOf({ ...AIGERIM, logo_url: 'https://test.supabase.co/storage/v1/object/public/a.png' }) });
        expect(plates()[0].querySelector('img')).toBeNull();
        expect(plates()[0].querySelector('svg')).toBeTruthy();
        complete.mockRestore();
    });
});

describe('the places of last time', () => {
    const LAST: HomeFirst = { salons: [ALTYNAI, AIGERIM, NUR], total: 3, times: TIMES, fresh: false };

    it('hang at once in the order of that time, which itself is not told; the present ones take their place in one go', async () => {
        const list = later<HomeList>();
        const times = later<HomeTimes>();
        await openHome('/', { first: LAST, list: list.promise, times: times.promise });
        expect(screen.queryByTestId('home-loading')).toBeNull();
        expect(names()).toEqual(['aig', 'nur', 'alt']);
        for (const slug of names()) expect(timeOf(slug!).getAttribute('data-kind')).toBe('loading');
        // An offer of an hour ago is not told either, nor the queue of that moment.
        expect(screen.queryByTestId('plate-promo')).toBeNull();
        expect(screen.queryByTestId('plate-queue')).toBeNull();
        expect(plates()[0].querySelector('.sr-only')?.textContent).not.toContain('16:15');
        expect(screen.getByTestId('home-plates').getAttribute('aria-busy')).toBe('true');

        // One place is gone and another has come: the board waits for the times and changes once.
        const saltanat = place('sal', 'Салтанат');
        await list.come(listOf(saltanat, AIGERIM, NUR));
        expect(names()).toEqual(['aig', 'nur', 'alt']);
        await times.come({ availability: answer([free('sal', '2026-12-08T10:00:00Z'), ...TIMES.businesses.slice(1)]), queues: [] });
        expect(names()).toEqual(['sal', 'aig', 'nur']);
        expect(timeOf('aig').textContent).toContain('16:15');
        expect(screen.getByTestId('home-plates').getAttribute('aria-busy')).toBeNull();
    });

    it('the favorites come first among them too', async () => {
        await openHome('/', { first: LAST, times: later<HomeTimes>().promise, favorites: ['alt-b'] });
        expect(names()).toEqual(['alt', 'aig', 'nur']);
    });

    it('while the favorites are being read the places hang without them', async () => {
        const favorites = later<string[]>();
        await openHome('/', { first: LAST, times: later<HomeTimes>().promise, favorites: favorites.promise });
        expect(screen.queryByTestId('home-loading')).toBeNull();
        expect(names()).toEqual(['aig', 'nur', 'alt']);
        await favorites.come(['alt-b']);
        expect(names()).toEqual(['alt', 'aig', 'nur']);
    });

    it('a waiting plate does not lead to the branch and the day of the time it does not tell', async () => {
        const two = { ...AIGERIM, branches: [...AIGERIM.branches, { id: 'aig-c', name: 'Юг', address: 'Ош, улица Навои, 2' }] };
        const last = answer([{ ...free('aig', '2026-12-09T08:00:00Z'), nearest: { branchId: 'aig-c', day: TOMORROW, startAt: '2026-12-09T08:00:00Z' } }, free('nur', '2026-12-08T10:00:00Z')]);
        const times = later<HomeTimes>();
        await openHome('/', { first: { salons: [two, NUR], total: 2, times: last, fresh: false }, list: listOf(two, NUR), times: times.promise });
        expect(names()).toEqual(['nur', 'aig']);
        expect(plates()[1].getAttribute('href')).toBe('/b/aig?branch=aig-b&d=2026-12-08');
        expect(plates()[1].textContent).not.toContain('Навои');
        await times.come({ availability: last, queues: [] });
        expect(plates()[1].getAttribute('href')).toBe('/b/aig?branch=aig-c&d=2026-12-09');
        expect(plates()[1].textContent).toContain('Навои');
    });

    it('with a time told a moment ago they are whole at once', async () => {
        const times = later<HomeTimes>();
        await openHome('/', { first: { ...LAST, fresh: true }, times: times.promise });
        expect(timeOf('aig').textContent).toContain('16:15');
        expect(screen.getByTestId('plate-promo')).toBeTruthy();
        await times.come({ availability: answer([free('aig', '2026-12-08T11:00:00Z'), ...TIMES.businesses.filter((item) => item.bizId !== 'aig')]), queues: ['alt'] });
        expect(timeOf('aig').textContent).toContain('17:00');
        expect(screen.getByTestId('plate-queue')).toBeTruthy();
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('today was over already: the day sign stands on tomorrow from the start', async () => {
        const times = later<HomeTimes>();
        const over = answer([free('aig', '2026-12-09T04:00:00Z'), free('nur', '2026-12-09T08:00:00Z'), free('alt', '2026-12-11T03:00:00Z')]);
        await openHome('/', { first: { ...LAST, times: over }, times: times.promise });
        expect(day('tomorrow').getAttribute('aria-pressed')).toBe('true');
        // The plates lead where the sign says.
        expect(plates()[0].getAttribute('href')).toBe('/b/aig?branch=aig-b&d=2026-12-09');
        expect(screen.queryByTestId('home-note')).toBeNull();
        await times.come({ availability: over, queues: [] });
        expect(day('tomorrow').getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByTestId('home-note').textContent).toBe(ru['home.note.tomorrowInstead']);
    });

    it('another day chosen before the present ones came: the times of the first day are not shown for it', async () => {
        const times = later<HomeTimes>();
        mockRequests({ '/api/public/availability': () => jsonAnswer(200, { ok: true, data: answer([free('aig', '2026-12-09T05:00:00Z'), ...TIMES.businesses.filter((item) => item.bizId !== 'aig')], TOMORROW) }) });
        await openHome('/', { first: { ...LAST, fresh: true }, times: times.promise });
        await act(async () => { fireEvent.click(day('tomorrow')); });
        expect(day('tomorrow').getAttribute('aria-pressed')).toBe('true');
        expect(timeOf('aig').getAttribute('data-kind')).toBe('loading');
        await times.come(WORLD.times as HomeTimes);
        await wait(0);
        expect(timeOf('aig').textContent).toBe(`с 11:00${ru['home.plate.book']}`);
    });

    it.each([
        ['«никого нет» is said by the present list', listOf(), 'home-nobody'],
        ['a list that could not be read says so', { ok: false } as HomeList, 'home-failed'],
    ])('%s', async (_what, present, message) => {
        const list = later<HomeList>();
        await openHome('/?q=место', { first: LAST, list: list.promise, times: { availability: null, queues: [] } });
        expect(names()).toHaveLength(3);
        expect(screen.queryByTestId(message)).toBeNull();
        await list.come(present);
        expect(names()).toHaveLength(0);
        expect(screen.getByTestId(message)).toBeTruthy();
    });

    it('another filter has places of its own: they hang at once instead of those of the former one', async () => {
        const view = await openHome();
        const times = later<HomeTimes>();
        const others = await homeOf({ cat: 'massazh' }, { first: { ...LAST, salons: [NUR], total: 1 }, list: listOf(NUR), times: times.promise });
        await act(async () => { startTransition(() => { view.rerender(others); }); });
        expect(names()).toEqual(['nur']);
        expect(timeOf('nur').getAttribute('data-kind')).toBe('loading');
        await times.come(WORLD.times as HomeTimes);
        expect(timeOf('nur').getAttribute('data-kind')).toBe('later');
    });

    it('a page read again keeps its plates until the new ones are there, whatever was kept', async () => {
        const view = await openHome();
        const times = later<HomeTimes>();
        const again = await homeOf({}, { first: { ...LAST, salons: [NUR], total: 1 }, times: times.promise });
        await act(async () => { startTransition(() => { view.rerender(again); }); });
        expect(names()).toEqual(['aig', 'nur', 'alt']);
        expect(timeOf('aig').textContent).toContain('16:15');
        await times.come({ availability: answer([free('nur', '2026-12-08T10:00:00Z'), ...TIMES.businesses.filter((item) => item.bizId !== 'nur')]), queues: [] });
        expect(names()).toEqual(['nur', 'aig', 'alt']);
    });
});

describe('the day', () => {
    it('another day is asked once and kept in the address; the plates wait for it as they were', async () => {
        const tomorrow = later<Response>();
        const fetchMock = mockRequests({ '/api/public/availability': () => tomorrow.promise });
        await openHome();

        await act(async () => { fireEvent.click(day('tomorrow')); });
        expect(window.location.search).toBe('?d=tomorrow');
        expect(day('tomorrow').getAttribute('aria-pressed')).toBe('true');
        expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('day=2026-12-09'), expect.anything());
        expect(timeOf('aig').textContent).toContain('16:15');
        expect(screen.getByTestId('home-plates').getAttribute('aria-busy')).toBe('true');

        await tomorrow.come(jsonAnswer(200, { ok: true, data: answer([free('aig', '2026-12-09T05:00:00Z'), free('nur', '2026-12-09T08:00:00Z'), free('alt', null)], TOMORROW) }));
        expect(timeOf('aig').textContent).toBe(`с 11:00${ru['home.plate.book']}`);
        expect(plates()[0].getAttribute('href')).toBe('/b/aig?branch=aig-b&d=2026-12-09');
        expect(screen.getByTestId('home-plates').getAttribute('aria-busy')).toBeNull();

        // «Сегодня» came with the page.
        await act(async () => { fireEvent.click(day('today')); });
        expect(window.location.search).toBe('?d=today');
        expect(timeOf('aig').textContent).toContain('16:15');
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(router.refresh).not.toHaveBeenCalled();
    });

    it('«Другой день» opens the 14 days; the chosen one takes the place of the third button', async () => {
        mockRequests({ '/api/public/availability': () => jsonAnswer(200, { ok: true, data: answer(TIMES.businesses, '2026-12-11') }) });
        await openHome('/?cat=massazh');

        fireEvent.click(day('other'));
        const sheet = screen.getByRole('dialog', { name: ru['home.day.sheetTitle'] });
        expect(within(sheet).getAllByRole('radio')).toHaveLength(14);
        await act(async () => { fireEvent.click(within(sheet).getByRole('radio', { name: 'Пт, 11 дек.' })); });

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(day('other').textContent).toBe('Пт, 11 дек.');
        expect(day('other').getAttribute('aria-pressed')).toBe('true');
        // The other filters stay.
        expect(window.location.search).toBe('?cat=massazh&d=2026-12-11');
        expect(timeOf('alt').getAttribute('data-kind')).toBe('free');
    });

    it('late in the evening the page opens on tomorrow by itself and says so; «Сегодня» can still be looked at', async () => {
        const evening = answer([free('aig', '2026-12-09T04:00:00Z'), free('nur', '2026-12-09T08:00:00Z'), free('alt', '2026-12-11T03:00:00Z')]);
        await openHome('/', { times: { availability: evening, queues: [] } });

        expect(day('tomorrow').getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByTestId('home-note').textContent).toBe(ru['home.note.tomorrowInstead']);
        expect(timeOf('aig').textContent).toBe(`с 10:00${ru['home.plate.book']}`);
        expect(window.location.search).toBe('');

        await act(async () => { fireEvent.click(day('today')); });
        expect(day('today').getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByTestId('home-note').textContent).toBe(ru['home.note.noneToday']);
        expect(timeOf('aig').textContent).toBe(`10:00${ru['home.row.tomorrow']}`);
    });

    it('chosen before any time is known: the plates lead to the day of the sign', async () => {
        mockRequests({ '/api/public/availability': () => new Promise(() => undefined) });
        await openHome('/', { times: { availability: null, queues: [] } });
        await act(async () => { fireEvent.click(day('tomorrow')); });
        expect(timeOf('aig').getAttribute('data-kind')).toBe('loading');
        expect(plates().every((plate) => plate.getAttribute('href')!.endsWith(`d=${TOMORROW}`))).toBe(true);
    });

    it('a chosen day without free time is named', async () => {
        await openHome('/?d=2026-12-10', { times: { availability: answer(TIMES.businesses.slice(0, 1), '2026-12-10'), queues: [] }, list: listOf(ALTYNAI) });
        expect(loadHomeBoard).toHaveBeenCalledWith(expect.anything(), '2026-12-10');
        expect(screen.getByTestId('home-note').textContent).toBe(ru['home.note.noneThatDay']);
    });

    it('a page left open for more than five minutes is read again when somebody comes back', async () => {
        await openHome();
        const back = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
        await back();
        expect(router.refresh).not.toHaveBeenCalled();
        await wait(5 * 60_000 + 1);
        await back();
        expect(router.refresh).toHaveBeenCalledTimes(1);
    });
});

describe('what to look for', () => {
    it('a kind of service: the button answers at once, a second press takes it off; the day stays', async () => {
        await openHome('/?d=tomorrow', { times: { availability: answer(TIMES.businesses, TOMORROW), queues: [] } });
        const kinds = within(screen.getByTestId('home-chips')).getAllByRole('button').filter((button) => button.dataset.kind);
        expect(kinds.map((button) => button.textContent)).toEqual(['Барбершоп', 'Массаж']);
        await act(async () => { fireEvent.click(kinds[1]); });
        expect(router.push).toHaveBeenLastCalledWith('/?cat=massazh&d=tomorrow', { scroll: false });
    });

    it('the chosen kind is pressed and read by the server', async () => {
        await openHome('/?cat=massazh');
        expect(loadHomeBoard).toHaveBeenCalledWith({ audience: null, q: '', cat: 'massazh', specialty: null, page: 1 }, TODAY);
        const chosen = screen.getByRole('button', { name: 'Массаж' });
        expect(chosen.getAttribute('aria-pressed')).toBe('true');
        await act(async () => { fireEvent.click(chosen); });
        expect(router.push).toHaveBeenLastCalledWith('/', { scroll: false });
    });

    it('one kind is no choice', async () => {
        await openHome('/', { kinds: WORLD.kinds.slice(0, 1) });
        expect(screen.queryByRole('button', { name: 'Барбершоп' })).toBeNull();
        expect(screen.getByTestId('audience-chip')).toBeTruthy();
    });

    it('an old link with a specialty still works: it is read, seen and can be taken off', async () => {
        await openHome('/?specialty=nails&q=гель');
        expect(loadHomeBoard).toHaveBeenCalledWith(expect.objectContaining({ specialty: 'nails', q: 'гель' }), TODAY);
        expect(plates()[0].getAttribute('href')).toContain('s=nails');
        await act(async () => { fireEvent.click(screen.getByTestId('specialty-chip')); });
        expect(router.push).toHaveBeenLastCalledWith(`/?q=${encodeURIComponent('гель')}`, { scroll: false });
    });

    it('the list answers while somebody types; one letter is not a question; Enter does not wait', async () => {
        await openHome('/?cat=massazh');
        const field = screen.getByTestId('home-search');
        const type = (value: string) => fireEvent.change(field, { target: { value } });

        type('А');
        await wait(1_000);
        expect(router.replace).not.toHaveBeenCalled();
        type('Айг');
        await wait(349);
        expect(router.replace).not.toHaveBeenCalled();
        await wait(1);
        expect(router.replace).toHaveBeenLastCalledWith(`/?cat=massazh&q=${encodeURIComponent('Айг')}`, { scroll: false });

        type('Айгерим ');
        await act(async () => { fireEvent.submit(screen.getByRole('search')); });
        expect(router.replace).toHaveBeenLastCalledWith(`/?cat=massazh&q=${encodeURIComponent('Айгерим')}`, { scroll: false });
        await wait(1_000);
        expect(router.replace).toHaveBeenCalledTimes(2);

        await act(async () => { fireEvent.click(screen.getByTestId('home-search-clear')); });
        expect((field as HTMLInputElement).value).toBe('');
        expect(router.replace).toHaveBeenLastCalledWith('/?cat=massazh', { scroll: false });
    });

    it('an Enter pressed before the page works keeps the other filters', async () => {
        await openHome('/?cat=massazh&d=tomorrow', { times: { availability: answer(TIMES.businesses, TOMORROW), queues: [] } });
        const kept = [...screen.getByRole('search').querySelectorAll<HTMLInputElement>('input[type="hidden"]')].map(({ name, value }) => [name, value]);
        expect(screen.getByRole('search').getAttribute('action')).toBe('/');
        expect(kept).toEqual([['cat', 'massazh'], ['d', 'tomorrow']]);
    });

    it('nobody by these words: what is chosen is named, and the two ways out', async () => {
        (resolveViewerAudience as jest.Mock).mockResolvedValue({ audience: 'men', signedIn: false });
        await openHome('/?q=массаж&cat=barbershop', { list: listOf() });
        const message = screen.getByTestId('home-nobody');
        expect(message.textContent).toContain('По запросу «массаж» никого нет');
        expect(message.textContent).toContain('Сейчас выбрано: Барбершоп, мужчинам.');
        await act(async () => { fireEvent.click(within(message).getByRole('button', { name: ru['home.none.everywhere'] })); });
        expect(router.push).toHaveBeenLastCalledWith(`/?q=${encodeURIComponent('массаж')}`, { scroll: false });
        await act(async () => { fireEvent.click(within(message).getByRole('button', { name: ru['home.none.showAll'] })); });
        expect(router.push).toHaveBeenLastCalledWith('/', { scroll: false });
        // The business that is not here yet can be called all the same.
        expect(screen.getByTestId('call-plate')).toBeTruthy();
    });

    it('nobody by words alone gets a hint; an empty list without filters has no buttons', async () => {
        await openHome('/?q=клининг', { list: listOf() });
        expect(screen.getByTestId('home-nobody').textContent).toContain(ru['home.none.queryHint']);
        expect(screen.queryByRole('button', { name: ru['home.none.everywhere'] })).toBeNull();
    });

    it('a list that was not read says so; the front and the days stay, and it can be asked again', async () => {
        await openHome('/', { list: { ok: false } });
        const failed = screen.getByTestId('home-failed');
        expect(failed.textContent).toContain(ru['home.failed.title']);
        expect(screen.queryByTestId('home-nobody')).toBeNull();
        expect(day('today')).toBeTruthy();
        await act(async () => { fireEvent.click(within(failed).getByRole('button')); });
        expect(router.refresh).toHaveBeenCalledTimes(1);
    });
});

describe('a long list', () => {
    const many = Array.from({ length: 20 }, (_, index) => place(`p${String(index).padStart(2, '0')}`, `Место ${index}`));
    const manyTimes = answer(many.map((salon, index) => free(salon.id, new Date(Date.UTC(2026, 11, 8, 10, index)).toISOString())));

    it('«Показать ещё» adds plates, brings the focus to the first of them and then the next page', async () => {
        await openHome('/?q=место', { list: { ok: true, salons: many, total: 45 }, times: { availability: manyTimes, queues: [] } });
        expect(plates()).toHaveLength(7);
        const more = () => screen.getByTestId('home-more');
        expect(more().textContent).toContain('7 из 45');
        await act(async () => { fireEvent.click(more()); });
        expect(plates()).toHaveLength(14);
        expect(document.activeElement).toBe(plates()[7]);
        expect(router.replace).not.toHaveBeenCalled();
        await act(async () => { fireEvent.click(more()); });
        expect(plates()).toHaveLength(20);
        expect(router.replace).toHaveBeenLastCalledWith(`/?q=${encodeURIComponent('место')}&page=2`, { scroll: false });
    });

    it('a dozen is simply shown', async () => {
        await openHome('/?q=дюжина', { list: listOf(...many.slice(0, 12)), times: { availability: answer(manyTimes.businesses.slice(0, 12)), queues: [] } });
        expect(plates()).toHaveLength(12);
        expect(screen.queryByTestId('home-more')).toBeNull();
    });

    it('a link to a later page opens all of them, and past the last page the search is offered', async () => {
        const salons = Array.from({ length: 100 }, (_, index) => place(`h${index}`, `Место ${index}`));
        await openHome('/?page=9', { list: { ok: true, salons, total: 130 }, times: { availability: null, queues: [] } });
        expect(loadHomeBoard).toHaveBeenCalledWith(expect.objectContaining({ page: 5 }), TODAY);
        expect(plates()).toHaveLength(100);
        expect(screen.queryByTestId('home-more')).toBeNull();
        expect(screen.getByTestId('home-plates').textContent).toContain('Показано 100 из 130');
    });
});

describe('for businesses', () => {
    it('a guest and a client are invited, with «бесплатно» only while it is so', async () => {
        await openHome();
        const sign = screen.getByTestId('home-invite');
        expect(sign.textContent).toContain(ru['home.invite.free']);
        expect(within(sign).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/business/apply', '/business']);
        expect(screen.getByTestId('home-live-queue')).toBeTruthy();
    });

    it('nothing is promised that is not so', async () => {
        await openHome('/', { facts: { queueExists: false, free: false } });
        expect(screen.getByTestId('home-invite').textContent).not.toContain(ru['home.invite.free']);
        expect(screen.queryByTestId('home-live-queue')).toBeNull();
    });

    it('who has a workspace is not invited', async () => {
        signIn({ hasStaff: true });
        await openHome();
        expect(screen.queryByTestId('home-invite')).toBeNull();
    });

    it('«Позовите его» copies the link to the page for businesses', async () => {
        const writeText = jest.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
        await openHome();
        await act(async () => { fireEvent.click(screen.getByTestId('call-plate')); });
        expect(writeText).toHaveBeenCalledWith(`${ru['home.call.message']} ${window.location.origin}/business`);
        expect(screen.getByTestId('call-plate').textContent).toContain(ru['home.call.copied']);
        await wait(3_000);
        expect(screen.getByTestId('call-plate').textContent).toContain(ru['home.call.send']);
    });
});

describe('the client\'s own visit', () => {
    const visit: HomeVisit = {
        kind: 'booking', id: '0b7b0c1e-0000-4000-8000-000000000001', status: 'confirmed', startAt: '2026-12-08T10:30:00Z', tz: 'Asia/Bishkek',
        place: 'Нур Студия', master: 'Азамат', address: 'Кыргызстан, Ош, улица Ленина, 205', directions: 'https://www.google.com/maps/dir/?api=1&destination=1', guest: false,
    };

    it('hangs first, and the title offers another one', async () => {
        await openHome('/', { visit });
        const sign = screen.getByTestId('home-visit');
        for (const text of [ru['home.visit.booked'], 'Сегодня в 16:30', 'Нур Студия, мастер Азамат', 'улица Ленина, 205']) expect(sign.textContent).toContain(text);
        expect(within(sign).getByRole('link', { name: ru['booking.success.open'] }).getAttribute('href')).toBe(`/booking/${visit.id}`);
        expect(within(sign).getAllByRole('link')[1].getAttribute('href')).toBe(visit.directions);
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(ru['home.titleAgain']);
        expect(screen.queryByTestId('home-visit-forget')).toBeNull();
    });

    it.each(['hold', 'dayClosed'] as const)('%s is not «Вы записаны»', async (status) => {
        await openHome('/', { visit: { ...visit, status } });
        expect(screen.getByTestId('home-visit').textContent).toContain(ru[`booking.status.${status}`]);
        expect(screen.getByTestId('home-visit').textContent).not.toContain(ru['home.visit.booked']);
    });

    it('made without an account it can be taken off the page', async () => {
        document.cookie = `kezek_guest_visit=${visit.id}~1796726400; path=/`;
        await openHome('/', { visit: { ...visit, guest: true } });
        await act(async () => { fireEvent.click(screen.getByTestId('home-visit-forget')); });
        expect(document.cookie).not.toContain(visit.id);
        expect(screen.queryByTestId('home-visit')).toBeNull();
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(ru['home.title']);
        expect(router.refresh).toHaveBeenCalledTimes(1);
    });

    it('a place in the live queue is kept fresh and leaves the page when it is over', async () => {
        const entry = {
            id: 'e1', status: 'waiting', close_reason: null, booking_id: 'b1', staff_id: 's1', start_at: '2026-12-08T09:40:00Z', end_at: '2026-12-08T10:10:00Z',
            eta_start: '2026-12-08T09:40:00Z', position: 3, people_ahead: 2, booked_ahead: 0, delay_min: 0, fits_today: true, told_by: null,
            joined_at: '2026-12-08T08:50:00Z', called_at: null, serving_at: null, closed_at: null, here_at: null, here_until: null, services: [],
            business: { name: 'Алтынай', slug: 'alt', tz: 'Asia/Bishkek' }, branch: { name: 'Центр', address: 'Ош, улица Ленина, 205' }, staff: { id: 's1', name: 'Азамат' },
        };
        let items: unknown[] = [entry];
        mockRequests({ '/api/queue/my': () => jsonAnswer(200, { ok: true, data: { items } }) });
        await openHome('/', { visit: { kind: 'queue', entry, directions: null } });
        await wait(0);
        const sign = screen.getByTestId('home-visit');
        expect(sign.textContent).toContain('2 человека');
        expect(sign.textContent).toContain('Подойти примерно в 15:40');
        expect(within(sign).getByRole('link').getAttribute('href')).toBe('/cabinet/queue?entry=e1');

        items = [{ ...entry, status: 'done', closed_at: '2026-12-08T09:20:00Z' }];
        await wait(15_000);
        await waitFor(() => expect(screen.queryByTestId('home-visit')).toBeNull());
        expect(router.refresh).toHaveBeenCalled();
    });

    // W-007: the page does not wait for the visit, and nothing moves when it comes.
    describe('while nobody knows which visit it is', () => {
        const title = () => screen.getByRole('heading', { level: 1 }).textContent;

        it('one is expected: its place is kept, everything else is there, and what is typed meanwhile stays', async () => {
            const known = later<HomeVisit | null>();
            await openHome('/', { visit: known.promise, expected: true });
            expect(screen.getByTestId('home-visit-waiting')).toBeTruthy();
            expect(title()).toBe(ru['home.titleAgain']);
            expect(names()).toEqual(['aig', 'nur', 'alt']);
            const search = screen.getByTestId<HTMLInputElement>('home-search');
            fireEvent.change(search, { target: { value: 'стриж' } });

            await known.come(visit);
            expect(screen.queryByTestId('home-visit-waiting')).toBeNull();
            expect(screen.getByTestId('home-visit').textContent).toContain('Сегодня в 16:30');
            expect(title()).toBe(ru['home.titleAgain']);
            expect(screen.getByTestId('home-search')).toBe(search);
            expect(search.value).toBe('стриж');
        });

        it('one is expected and there is none any more: the page is the ordinary one', async () => {
            const known = later<HomeVisit | null>();
            await openHome('/', { visit: known.promise, expected: true });
            await known.come(null);
            expect(screen.queryByTestId('home-visit-waiting')).toBeNull();
            expect(screen.queryByTestId('home-visit')).toBeNull();
            expect(title()).toBe(ru['home.title']);
        });

        it('none is expected: the ordinary page at once, and a visit booked elsewhere still comes', async () => {
            const known = later<HomeVisit | null>();
            await openHome('/', { visit: known.promise, expected: false });
            expect(screen.queryByTestId('home-visit-waiting')).toBeNull();
            expect(title()).toBe(ru['home.title']);
            await known.come(visit);
            expect(screen.getByTestId('home-visit')).toBeTruthy();
            expect(title()).toBe(ru['home.titleAgain']);
        });

        it('nothing to go by: the page waits for the visit itself', async () => {
            const known = later<HomeVisit | null>();
            const page = homeOf(openAddress('/'), { visit: known.promise, expected: null });
            const ready = jest.fn();
            void page.then(ready);
            await act(async () => {});
            expect(ready).not.toHaveBeenCalled();
            await known.come(visit);
            render(await page);
            expect(screen.getByTestId('home-visit')).toBeTruthy();
        });
    });

    describe('for the next time the browser remembers', () => {
        const LATER = Date.parse('2026-12-10T10:00:00Z');
        const remembered = () => document.cookie.split('; ').find((part) => part.startsWith(`${VISIT_AHEAD_COOKIE}=`));
        const until = () => visitAheadUntil(decodeURIComponent(remembered()?.slice(VISIT_AHEAD_COOKIE.length + 1) ?? ''), ME);

        it('that a visit is ahead', async () => {
            signIn();
            await openHome('/', { visit });
            expect(until()).toBe(Date.parse(visit.startAt) + 60 * 60_000);
        });

        it.each<[string, HomeVisit | null | undefined, number]>([
            ['none is any more', null, 0],
            ['nobody could tell: what is remembered stays', undefined, LATER],
        ])('%s', async (_name, answered, expected) => {
            signIn();
            rememberVisitAhead(ME, LATER);
            await openHome('/', { visit: answered });
            expect(screen.queryByTestId('home-visit')).toBeNull();
            expect(until()).toBe(expected);
        });

        it('nothing for a guest: their booking has a cookie of its own', async () => {
            await openHome('/', { visit: { ...visit, guest: true } });
            expect(remembered()).toBeUndefined();
        });
    });
});

it('the lists are asked for as soon as the side is known: the visit takes longer', async () => {
    const visit = later<HomeVisit | null>();
    const page = homeOf({}, { visit: visit.promise });
    await act(async () => {});
    expect(loadHomeBoard).toHaveBeenCalledTimes(1);
    expect(loadHomeKinds).toHaveBeenCalledTimes(1);
    await visit.come(null);
    await expect(page).resolves.toBeTruthy();
});

it('today is the date in Bishkek and goes to the times of the page', async () => {
    await openHome();
    expect(loadHomeBoard).toHaveBeenCalledWith({ audience: null, q: '', cat: null, specialty: null, page: 1 }, TODAY);
    expect(names()).toContain(NUR.slug);
});
