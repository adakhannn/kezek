import { localDayAndMinutes } from '@shared-client/availability';
import { useMemo, useSyncExternalStore } from 'react';

import type { HomeFacts, HomeFirst, HomeList, HomeSalon, HomeTimes, HomeVisit } from '@/app/_components/home/homeModel';
import type { AvailabilityResponse, BusinessAvailability } from '@/lib/publicAvailability';

/** Stand-ins for the tests of the home page «Живые таблички»: the router, invented places and their free time. */

/** 2026-12-08, 15:00 in Bishkek. */
export const NOW = new Date('2026-12-08T09:00:00Z');
export const TODAY = '2026-12-08';
export const TOMORROW = '2026-12-09';

const heard = new Set<() => void>();
const listen = (change: () => void) => {
    heard.add(change);
    return () => void heard.delete(change);
};
export const router = { push: jest.fn(), replace: jest.fn(), refresh: jest.fn() };

/** For `jest.mock('next/navigation')`: the address of the window is the address of the page, as Next keeps it. */
export const navigation = {
    useRouter: () => router,
    usePathname: () => window.location.pathname,
    useSearchParams: () => {
        const search = useSyncExternalStore(listen, () => window.location.search, () => '');
        return useMemo(() => new URLSearchParams(search), [search]);
    },
};

/** Opens an address; a later `history.replaceState` of the page is heard by `useSearchParams`, as in Next. */
export function openAddress(address: string): Record<string, string> {
    const change = window.history.replaceState.bind(window.history);
    jest.spyOn(window.history, 'replaceState').mockImplementation((...args) => {
        change(...args);
        heard.forEach((tell) => tell());
    });
    window.history.replaceState(null, '', address);
    return Object.fromEntries(new URL(address, window.location.origin).searchParams);
}

export function place(id: string, name: string, extra: Partial<HomeSalon> = {}): HomeSalon {
    return {
        id, slug: id, name, address: 'Кыргызстан, Ош, улица Ленина, 205', kind: { slug: 'barbershop', name: 'Барбершоп' }, review_avg: null,
        review_count: 0, logo_url: null, liveQueue: false, branches: [{ id: `${id}-b`, name: 'Центр', address: 'Кыргызстан, Ош, улица Ленина, 205' }],
        ...extra,
    };
}

/** The answer for one place: its nearest free start, null when there is none in 14 days. */
export function free(id: string, startAt: string | null, { promotion = false, failed = false } = {}): BusinessAvailability {
    const nearest = startAt ? { day: localDayAndMinutes(new Date(startAt), 'Asia/Bishkek')!.day, startAt } : null;
    const window = { start: '09:00', end: '20:00' };
    return {
        bizId: id,
        tz: 'Asia/Bishkek',
        hasPromotion: promotion,
        nearest: nearest ? { branchId: `${id}-b`, ...nearest } : null,
        branches: [failed
            ? { branchId: `${id}-b`, status: 'unavailable', hours: [], window }
            : { branchId: `${id}-b`, status: 'ok', hours: [window], window, cellMin: 30, mask: '0'.repeat(22), freeCount: 0, nearest }],
    };
}

export function answer(businesses: BusinessAvailability[], day = TODAY): AvailabilityResponse {
    return { day, generatedAt: NOW.toISOString(), businesses };
}

export const AIGERIM = place('aig', 'Айгерим Бьюти', { kind: { slug: 'manikyur-pedikyur', name: 'Маникюр и педикюр' }, review_avg: 4.8, review_count: 37 });
export const NUR = place('nur', 'Нур Студия', { branches: [{ id: 'nur-b', name: 'Центр', address: 'Ош, улица Курманжан Датки, 12А' }] });
export const ALTYNAI = place('alt', 'Алтынай', { liveQueue: true });

/** Aigerim is free today at 16:15, Nur tomorrow at 14:00, Altynai on Friday at 09:00. */
export const TIMES = answer([
    free('alt', '2026-12-11T03:00:00Z'), free('aig', '2026-12-08T10:15:00Z', { promotion: true }), free('nur', '2026-12-09T08:00:00Z'),
]);

export type HomeWorld = {
    /** The places of last time; left out: nothing was kept, so the first plates are those of the list. */
    first?: HomeFirst | null;
    list: HomeList | Promise<HomeList>;
    times: HomeTimes | Promise<HomeTimes>;
    kinds: Array<{ slug: string; name: string }>;
    facts: HomeFacts;
    favorites: string[] | Promise<string[]>;
    visit: HomeVisit | null | undefined | Promise<HomeVisit | null>;
    /** Whether the browser expects a visit; null: it knows nothing, so the page waits for the answer. */
    expected: boolean | null;
};

export const listOf = (...salons: HomeSalon[]): HomeList => ({ ok: true, salons, total: salons.length });

export const WORLD: HomeWorld = {
    list: listOf(ALTYNAI, AIGERIM, NUR),
    times: { availability: TIMES, queues: ['alt'] },
    kinds: [{ slug: 'barbershop', name: 'Барбершоп' }, { slug: 'massazh', name: 'Массаж' }],
    facts: { queueExists: true, free: true },
    favorites: [],
    visit: null,
    expected: null,
};

/** What `loadHomeBoard` answers in this world. */
export function boardOf({ first, list, times }: Pick<HomeWorld, 'first' | 'list' | 'times'>) {
    const present = Promise.resolve(list);
    return {
        first: first !== undefined ? Promise.resolve(first) : present.then((known): HomeFirst | null =>
            (known.ok && known.salons.length > 0 ? { salons: known.salons, total: known.total, times: null, fresh: false } : null)),
        list: present,
        times: Promise.resolve(times),
    };
}

export const jsonAnswer = (status: number, value: unknown) => ({ ok: status < 400, status, json: async () => value }) as unknown as Response;

/** The browser's own requests; what is not expected fails the test. */
export function mockRequests(answers: Record<string, () => Response | Promise<Response>> = {}): jest.Mock {
    const fetchMock = jest.fn(async (url: string) => {
        const key = Object.keys(answers).find((start) => url.startsWith(start));
        if (!key) throw new Error(`Unexpected fetch ${url}`);
        return answers[key]();
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
}
