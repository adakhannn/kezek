/**
 * Home of direction C «Ритм», package M2 (docs/design/CLIENT_REDESIGN_PLAN.md): salons split into
 * «Свободно сегодня» (nearest time + strip) and «Позже» from GET /api/public/availability (called
 * without the Authorization header), the day switch, the booked-day note, rows that open the salon page
 * on the branch of their time, availability as an enhancement, and the search sheet.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import HomeScreen from '../../screens/HomeScreen';
import { addIsoDays, formatShortDay, homeToday } from '../../screens/home/homeAvailability';
import { apiRequest } from '../../lib/api';
import { createTestQueryClient } from '../testQueryClient';

const mockNavigate = jest.fn();

jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
}));

jest.mock('../../hooks/useNetworkStatus', () => ({
    useNetworkStatus: () => ({ isOffline: false }),
}));

jest.mock('../../lib/api', () => ({
    apiRequest: jest.fn(),
}));

jest.mock('../../lib/supabase', () => {
    const table = () => {
        const result = () => Promise.resolve({ data: [{ id: 'br-1b', address: 'Кыргызстан, Ош, улица Курманжан Датка, 7' }], error: null });
        const builder: Record<string, unknown> = {};
        for (const method of ['select', 'eq', 'in', 'order']) builder[method] = () => builder;
        builder.then = (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => result().then(resolve, reject);
        return builder;
    };
    return {
        supabase: {
            auth: {
                // Nobody is signed in (C1).
                getUser: jest.fn(async () => ({
                    data: { user: null },
                    error: Object.assign(new Error('Auth session missing!'), { name: 'AuthSessionMissingError' }),
                })),
            },
            from: jest.fn(() => table()),
        },
    };
});

const salon = (id: string, name: string) => ({
    id,
    name,
    slug: id,
    address: 'Кыргызстан, Ош, улица Ленина, 1',
    phones: null,
    categories: null,
    review_avg: 4.8,
    review_count: 12,
});

const TODAY = homeToday();
const TOMORROW = addIsoDays(TODAY, 1);
/** «HH:MM» in Bishkek (UTC+6) as an ISO instant on `day`. */
const at = (day: string, time: string) => {
    const [h, m] = time.split(':').map(Number);
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCMinutes(h * 60 + m - 6 * 60);
    return date.toISOString();
};

const okBranch = (branchId: string, day: string, mask: string, nearest: { day: string; startAt: string } | null) => ({
    branchId,
    status: 'ok',
    hours: [{ start: '09:00', end: '21:00' }],
    window: { start: '09:00', end: '21:00' },
    cellMin: 30,
    mask,
    freeCount: mask.split('1').length - 1,
    nearest,
});

// 24 cells 09:00–21:00: free 14:00–16:00 (cells 10–13) and 17:00–18:00 (16–17).
const MASK_TODAY = '000000000011110011000000';

function availabilityFor(day: string) {
    const businesses = [
        // Free on `day` at 14:00 on its second branch.
        {
            bizId: 'biz-a',
            tz: 'Asia/Bishkek',
            hasPromotion: true,
            nearest: { branchId: 'br-1b', day, startAt: at(day, '14:00') },
            branches: [okBranch('br-1b', day, MASK_TODAY, { day, startAt: at(day, '14:00') })],
        },
        // Earlier on `day`: sorts first.
        {
            bizId: 'biz-b',
            tz: 'Asia/Bishkek',
            hasPromotion: false,
            nearest: { branchId: 'br-2', day, startAt: at(day, '10:30') },
            branches: [okBranch('br-2', day, '000110000000000000000000', { day, startAt: at(day, '10:30') })],
        },
        // Next free the day after.
        {
            bizId: 'biz-c',
            tz: 'Asia/Bishkek',
            hasPromotion: false,
            nearest: { branchId: 'br-3', day: addIsoDays(day, 1), startAt: at(addIsoDays(day, 1), '11:00') },
            branches: [okBranch('br-3', day, '0'.repeat(24), { day: addIsoDays(day, 1), startAt: at(addIsoDays(day, 1), '11:00') })],
        },
        // Nothing within 14 days.
        { bizId: 'biz-d', tz: 'Asia/Bishkek', hasPromotion: false, nearest: null, branches: [okBranch('br-4', day, '0'.repeat(24), null)] },
        // biz-e is missing from the answer (its computation failed): no time, last.
    ];
    return { ok: true, data: { day, generatedAt: new Date().toISOString(), businesses } };
}

const CATALOGUE = [salon('biz-e', 'Echo'), salon('biz-d', 'Delta'), salon('biz-c', 'Charlie'), salon('biz-a', 'Alpha Beauty'), salon('biz-b', 'Bravo')];

type Handler = (endpoint: string) => unknown;

function setApi(overrides: Handler = () => undefined) {
    jest.mocked(apiRequest).mockImplementation(async (endpoint: string) => {
        const override = overrides(endpoint);
        if (override !== undefined) {
            if (override instanceof Error) throw override;
            return override as never;
        }
        if (endpoint.startsWith('/mobile/businesses')) return CATALOGUE as never;
        if (endpoint.startsWith('/public/availability')) {
            const day = new URLSearchParams(endpoint.split('?')[1]).get('day') ?? TODAY;
            return availabilityFor(day) as never;
        }
        if (endpoint.startsWith('/public/specialties')) return { ok: true, data: [] } as never;
        return [] as never;
    });
}

function renderHome() {
    return render(
        <QueryClientProvider client={createTestQueryClient()}>
            <HomeScreen />
        </QueryClientProvider>,
    );
}

/** The salon ids of a section in screen order. */
function rowIdsAfter(titleTestId: string, untilTestId?: string): string[] {
    const list = screen.UNSAFE_getByType(require('react-native').FlatList);
    const data = list.props.data as { type: string; key: string; row?: { business: { id: string } } }[];
    const start = data.findIndex((item) => item.key === titleTestId);
    const end = untilTestId ? data.findIndex((item) => item.key === untilTestId) : data.length;
    return data.slice(start + 1, end).filter((item) => item.type === 'row').map((item) => item.row!.business.id);
}

describe('home of direction C', () => {
    beforeEach(() => {
        mockNavigate.mockClear();
        jest.mocked(apiRequest).mockReset();
        setApi();
    });

    test('splits salons into «Свободно сегодня» by nearest start and «Позже» (failed, then none, last)', async () => {
        renderHome();

        expect(await screen.findByText('Свободно сегодня', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Позже')).toBeTruthy();
        expect(rowIdsAfter('free', 'later')).toEqual(['biz-b', 'biz-a']);
        expect(rowIdsAfter('later')).toEqual(['biz-c', 'biz-e', 'biz-d']);
        // No count next to a title.
        expect(screen.queryByText(/Свободно сегодня ·/)).toBeNull();
    });

    test('asks package S for the loaded salons without the Authorization header', async () => {
        renderHome();
        await screen.findByText('Свободно сегодня', {}, { timeout: 5000 });

        const call = jest.mocked(apiRequest).mock.calls.find(([endpoint]) => endpoint.startsWith('/public/availability'))!;
        const params = new URLSearchParams(call[0].split('?')[1]);
        expect(params.get('day')).toBe(TODAY);
        expect(params.get('biz')).toBe('biz-e,biz-d,biz-c,biz-a,biz-b');
        expect(call[1]).toEqual({ skipAuth: true });
        const specialties = jest.mocked(apiRequest).mock.calls.find(([endpoint]) => endpoint.startsWith('/public/specialties'))!;
        expect(specialties[1]).toEqual({ skipAuth: true });
    });

    test('a free row: nearest time with «сегодня», the strip, «Акция», the branch address and one label', async () => {
        renderHome();
        await screen.findByText('Свободно сегодня', {}, { timeout: 5000 });
        const row = screen.getByTestId('home-salon-biz-a');

        const nearest = within(row).getByTestId('home-salon-biz-a-nearest', { includeHiddenElements: true });
        expect(within(nearest).getByText('14:00', { includeHiddenElements: true })).toBeTruthy();
        expect(within(nearest).getByText('сегодня', { includeHiddenElements: true })).toBeTruthy();
        expect(within(row).getByTestId('home-salon-biz-a-strip', { includeHiddenElements: true })).toBeTruthy();
        expect(within(row).getByTestId('home-salon-biz-a-promo')).toBeTruthy();

        // The address is the branch's (br-1b), shortened; the label says everything the row shows.
        await waitFor(() => expect(row.props.accessibilityLabel).toContain('улица Курманжан Датка, 7'));
        expect(row.props.accessibilityLabel).toContain('Alpha Beauty');
        expect(row.props.accessibilityLabel).toContain('Акция');
        expect(row.props.accessibilityLabel).toContain('ближайшее время сегодня 14:00');
        expect(row.props.accessibilityLabel).toContain('Свободно 14:00–16:00, 17:00–18:00');
    });

    test('«Позже» rows: «завтра», «Нет мест на 2 недели», and no block when the answer failed; no strips', async () => {
        renderHome();
        await screen.findByText('Позже', {}, { timeout: 5000 });

        const charlie = screen.getByTestId('home-salon-biz-c');
        expect(within(charlie).getByText('завтра', { includeHiddenElements: true })).toBeTruthy();
        expect(within(charlie).queryByTestId('home-salon-biz-c-strip', { includeHiddenElements: true })).toBeNull();
        expect(within(screen.getByTestId('home-salon-biz-d')).getByText('Нет мест на 2 недели', { includeHiddenElements: true })).toBeTruthy();
        expect(within(screen.getByTestId('home-salon-biz-e')).queryByTestId('home-salon-biz-e-nearest', { includeHiddenElements: true })).toBeNull();
    });

    test('a row opens the salon page on the branch of its time, with the day', async () => {
        renderHome();
        await screen.findByText('Свободно сегодня', {}, { timeout: 5000 });
        fireEvent.press(screen.getByTestId('home-salon-biz-a'));

        expect(mockNavigate).toHaveBeenCalledWith('Business', {
            slug: 'biz-a',
            previewName: 'Alpha Beauty',
            branch: 'br-1b',
            day: TODAY,
        });
    });

    test('«Завтра» asks for tomorrow and re-sorts into «Свободно завтра»', async () => {
        renderHome();
        await screen.findByText('Свободно сегодня', {}, { timeout: 5000 });

        fireEvent.press(screen.getByTestId('home-day-tomorrow'));

        expect(await screen.findByText('Свободно завтра')).toBeTruthy();
        expect(jest.mocked(apiRequest)).toHaveBeenCalledWith(expect.stringContaining(`day=${TOMORROW}`), { skipAuth: true });
        expect(screen.getByTestId('home-day-tomorrow').props.accessibilityState).toMatchObject({ checked: true });
    });

    test('«Другой день» opens the 14-day sheet; the picked date then names the segment and the section', async () => {
        renderHome();
        await screen.findByText('Свободно сегодня', {}, { timeout: 5000 });

        fireEvent.press(screen.getByTestId('home-day-other'));
        const later = addIsoDays(TODAY, 3);
        fireEvent.press(await screen.findByTestId(`home-day-sheet-days-${later}`));

        const label = formatShortDay(later, 'ru');
        // Mid-sentence the Russian date is lower case, as on the website.
        expect(await screen.findByText(`Свободно ${formatShortDay(later, 'ru', { lower: true })}`)).toBeTruthy();
        expect(within(screen.getByTestId('home-day-other')).getByText(label)).toBeTruthy();
        expect(screen.getByTestId('home-day-other').props.accessibilityLabel).toBe(`Другой день: ${label}`);
    });

    test('everything booked today: the title stays with «На этот день всё занято» and «Смотреть завтра»', async () => {
        setApi((endpoint) => {
            if (!endpoint.startsWith('/public/availability')) return undefined;
            const day = new URLSearchParams(endpoint.split('?')[1]).get('day')!;
            const answer = availabilityFor(day);
            // On today nobody has a start; tomorrow the normal answer.
            if (day === TODAY) {
                answer.data.businesses = answer.data.businesses.map((entry) => ({
                    ...entry,
                    nearest: entry.nearest ? { ...entry.nearest, day: TOMORROW, startAt: at(TOMORROW, '12:00') } : null,
                }));
            }
            return answer;
        });
        renderHome();

        expect(await screen.findByText('На этот день всё занято')).toBeTruthy();
        expect(screen.getByText('Свободно сегодня')).toBeTruthy();
        fireEvent.press(screen.getByText('Смотреть завтра'));
        expect(await screen.findByText('Свободно завтра')).toBeTruthy();
    });

    test('availability failing is not an error: one «Салоны» list without times or strips', async () => {
        setApi((endpoint) => (endpoint.startsWith('/public/availability') ? new Error('HTTP 503') : undefined));
        renderHome();

        expect(await screen.findByText('Alpha Beauty')).toBeTruthy();
        await waitFor(() => expect(screen.getByText('Где записаться')).toBeTruthy());
        expect(screen.queryByText('Свободно сегодня')).toBeNull();
        expect(screen.queryByText('Не удалось загрузить список')).toBeNull();
        expect(screen.queryByTestId('home-salon-biz-a-nearest', { includeHiddenElements: true })).toBeNull();
        expect(screen.queryByTestId('home-salon-biz-a-strip', { includeHiddenElements: true })).toBeNull();
    });

    test('the catalogue failing shows the error with «Повторить» in place of the lists; the switch and dock stay', async () => {
        setApi((endpoint) => (endpoint.startsWith('/mobile/businesses') ? new Error('HTTP 500') : undefined));
        renderHome();

        expect(await screen.findByText('Повторить', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByTestId('home-day')).toBeTruthy();
        expect(screen.getByTestId('home-search-dock')).toBeTruthy();
    });

    test('a tile with no salons for the side: «Пока никто не предлагает эту услугу» and «Показать все»', async () => {
        setApi((endpoint) => {
            if (endpoint.startsWith('/public/specialties')) return { ok: true, data: [{ slug: 'brows_lashes', salonCount: 1 }, { slug: 'hair', salonCount: 1 }] };
            if (endpoint.startsWith('/mobile/businesses?specialty=')) return [];
            return undefined;
        });
        renderHome();

        fireEvent.press(await screen.findByTestId('home-tiles-brows_lashes'));
        expect(await screen.findByText('Пока никто не предлагает эту услугу')).toBeTruthy();
        fireEvent.press(screen.getByText('Показать все'));
        expect(await screen.findByText('Alpha Beauty')).toBeTruthy();
    });

    test('search: «Найти» applies the query to home with «По запросу …» and «×»; recent searches return', async () => {
        renderHome();
        await screen.findByText('Свободно сегодня', {}, { timeout: 5000 });

        fireEvent.press(screen.getByTestId('home-search-open'));
        const input = await screen.findByTestId('home-search-input');
        fireEvent.changeText(input, 'стрижка');
        fireEvent(input, 'submitEditing');

        expect(await screen.findByText('По запросу «стрижка»')).toBeTruthy();
        expect(jest.mocked(apiRequest)).toHaveBeenCalledWith(expect.stringContaining('/mobile/businesses?search=%D1%81'));
        expect(screen.queryByText('Свободно сегодня')).toBeNull();
        // Search rows keep their times but no strips.
        expect(screen.queryByTestId('home-salon-biz-a-strip', { includeHiddenElements: true })).toBeNull();

        fireEvent.press(screen.getByTestId('home-section-search-clear'));
        expect(await screen.findByText('Свободно сегодня', {}, { timeout: 5000 })).toBeTruthy();

        fireEvent.press(screen.getByTestId('home-search-open'));
        expect(await screen.findByTestId('home-search-recent-стрижка')).toBeTruthy();
    });
});
