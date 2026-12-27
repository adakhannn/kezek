/**
 * What the server tells the home screen, for its tests (screens/Home*.test.tsx): places, their free times and the answers around them.
 */
import { addCalendarDays, homeToday, type HomeSalon, type MobileHomeDto } from '@shared-client/homePlates';

import type { apiRequest } from '../lib/api';

export const TODAY = homeToday();
export const TOMORROW = addCalendarDays(TODAY, 1);

/** «14:00» of Osh (UTC+6) on `day`, as the server writes it. */
export const at = (day: string, time: string) => new Date(`${day}T${time}:00+06:00`).toISOString();

export const BARBERSHOP = { slug: 'barbershop', name: 'Барбершоп' };
export const NAILS = { slug: 'manikyur-pedikyur', name: 'Маникюр и педикюр' };

export const place = (id: string, name: string, more: Partial<HomeSalon> = {}): HomeSalon => ({
    id,
    slug: `${id}-page`,
    name,
    address: 'Кыргызстан, Ош, улица Ленина, 1',
    kind: BARBERSHOP,
    review_avg: null,
    review_count: 0,
    logo_url: null,
    cover_url: null,
    liveQueue: false,
    branches: [{ id: `${id}-1`, name: 'Филиал 1', address: 'Кыргызстан, Ош, улица Ленина, 1' }],
    ...more,
});

/** GET /api/mobile/home. */
export const homePage = (salons: HomeSalon[], more: Partial<MobileHomeDto> = {}) => ({
    ok: true,
    data: { total: salons.length, salons, queues: [], kinds: [BARBERSHOP, NAILS], facts: { queueExists: false, free: true }, ...more } satisfies MobileHomeDto,
});

/** The free time of one place: its nearest start, or null when there is none in 14 days. */
export const free = (id: string, day: string | null, time = '14:00', { branch = `${id}-1`, promo = false, read = true } = {}) => ({
    bizId: id,
    tz: 'Asia/Bishkek',
    hasPromotion: promo,
    nearest: day ? { branchId: branch, day, startAt: at(day, time) } : null,
    branches: [{ branchId: branch, status: read ? 'ok' : 'unavailable', hasPromotion: promo }],
});

/** GET /api/public/availability. */
export const times = (day: string, businesses: ReturnType<typeof free>[]) => ({ ok: true, data: { day, generatedAt: at(day, '08:00'), businesses } });

/** The day a request for free times asks about. */
export const askedDay = (endpoint: string) => new URLSearchParams(endpoint.split('?')[1]).get('day') ?? '';

export const NEVER = new Promise<never>(() => undefined);

type Answer = object | null | ((endpoint: string) => unknown);

/** Answers by the beginning of the address, the longest first. An Error is thrown; an address without an answer is refused. */
export function serve(api: jest.MockedFunction<typeof apiRequest>, answers: Record<string, Answer>) {
    const starts = Object.keys(answers).sort((a, b) => b.length - a.length);
    api.mockImplementation(async (endpoint: string) => {
        const start = starts.find((known) => endpoint.startsWith(known));
        if (start === undefined) throw new Error(`Nobody answers ${endpoint}`);
        const answer = answers[start];
        const value = await (typeof answer === 'function' ? answer(endpoint) : answer);
        if (value instanceof Error) throw value;
        return value as never;
    });
}
