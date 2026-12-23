/**
 * Home pieces of direction C (docs/design/CLIENT_DESIGN_DIRECTION.md §3.1–§3.3, §5.1): the salon row,
 * the list states, the tiles, the section model, the short address and the Home header's «Войти».
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { formatCalendarDayShort } from '@shared-client/visitFormat';

import { SalonListState } from '../../screens/home/DiscoverySections';
import { NavigationSessionProvider } from '../../navigation/NavigationSessionContext';
import { HomeHeaderActions, HomeHeaderSignIn } from '../../screens/home/HomeHeaderBar';
import { SalonRow } from '../../screens/home/SalonSections';
import { ServiceTilesSection } from '../../screens/home/ServiceTilesSection';
import {
    addIsoDays,
    buildHomeSections,
    dayChoiceOf,
    formatShortDay,
    homeDays,
    maskToCells,
    type AvailabilityBusiness,
    type SalonRowModel,
} from '../../screens/home/homeAvailability';
import { pushRecentSearch } from '../../screens/home/recentSearches';
import type { HomeBusiness } from '../../screens/home/types';
import { createTranslate } from '../../i18n';
import { shortAddress } from '../../utils/address';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate }),
}));

const salon: HomeBusiness = {
    id: 'b1',
    name: 'Тестовый бизнес 2',
    slug: 'test-2',
    address: 'город республиканского подчинения Ош, Толойконский айылный аймак, улица Алымбека датки, 212',
    phones: ['+996500574029'],
    categories: ['hair', 'nails', 'spa'],
    review_avg: null,
    review_count: 0,
    logo_url: null,
};

const row = (patch: Partial<SalonRowModel> = {}): SalonRowModel => ({
    business: salon,
    nearest: { kind: 'unknown' },
    branchId: null,
    hasPromotion: false,
    strip: null,
    ...patch,
});

beforeEach(() => mockNavigate.mockClear());

describe('salon row', () => {
    test('monogram thumb, name, «Новое», the short address, no phone, no categories and no button', () => {
        render(<SalonRow row={row()} onOpen={jest.fn()} />);
        expect(screen.getByText('Тестовый бизнес 2')).toBeTruthy();
        expect(screen.getByText(/Новое · улица Алымбека датки, 212/)).toBeTruthy();
        expect(screen.queryByText(/500 574 029/)).toBeNull();
        expect(screen.queryByText('Записаться')).toBeNull();
        expect(screen.getByText('Т', { includeHiddenElements: true })).toBeTruthy();
    });

    test('a rated salon shows «★ 4.8» in the meta line', () => {
        render(<SalonRow row={row({ business: { ...salon, review_avg: 4.8, review_count: 23 } })} onOpen={jest.fn()} />);
        expect(screen.getByText('★ 4.8')).toBeTruthy();
        expect(screen.queryByText(/Новое/)).toBeNull();
    });

    test('the whole row is one link to the salon', () => {
        const onOpen = jest.fn();
        const model = row();
        render(<SalonRow row={model} onOpen={onOpen} />);
        const link = screen.getByTestId('home-salon-b1');
        expect(link.props.accessibilityRole).toBe('link');
        fireEvent.press(link);
        expect(onOpen).toHaveBeenCalledWith(model);
    });

    test('a branch address wins over the business address', () => {
        render(<SalonRow row={row({ branchId: 'br' })} branchAddress="Ош, улица Ленина, 5" onOpen={jest.fn()} />);
        expect(screen.getByText(/улица Ленина, 5/)).toBeTruthy();
    });

    test('nearest block: «сегодня» in the now colour, another day as «пт, 11 дек.», none as «Нет мест на 2 недели»', () => {
        const { rerender } = render(<SalonRow row={row({ nearest: { kind: 'time', time: '14:00', dayKind: 'today', day: '2026-12-11' } })} onOpen={jest.fn()} />);
        expect(screen.getByText('сегодня', { includeHiddenElements: true })).toBeTruthy();
        rerender(<SalonRow row={row({ nearest: { kind: 'time', time: '09:30', dayKind: 'date', day: '2026-12-11' } })} onOpen={jest.fn()} />);
        expect(screen.getByText('пт, 11 дек.', { includeHiddenElements: true })).toBeTruthy();
        rerender(<SalonRow row={row({ nearest: { kind: 'none' } })} onOpen={jest.fn()} />);
        expect(screen.getByText('Нет мест на 2 недели', { includeHiddenElements: true })).toBeTruthy();
        expect(screen.getByTestId('home-salon-b1').props.accessibilityLabel).toContain('Нет мест на 2 недели');
    });

    test('a cover fills the thumb when the salon has one', () => {
        const { rerender } = render(<SalonRow row={row()} onOpen={jest.fn()} />);
        expect(screen.queryByTestId('home-salon-b1-thumb-cover', { includeHiddenElements: true })).toBeNull();
        rerender(<SalonRow row={row({ business: { ...salon, cover_url: 'https://cdn.test/cover.jpg' } })} onOpen={jest.fn()} />);
        expect(screen.getByTestId('home-salon-b1-thumb-cover', { includeHiddenElements: true })).toBeTruthy();
    });
});

describe('salon list states', () => {
    const base = {
        isLoading: false,
        error: null,
        search: '',
        specialty: null,
        onRetry: jest.fn(),
        onClearSearch: jest.fn(),
        onClearSpecialty: jest.fn(),
    };

    test('loading shows row-shaped skeletons, not a text placeholder', () => {
        render(<SalonListState {...base} isLoading />);
        expect(screen.getByTestId('home-salons-loading')).toBeTruthy();
        expect(screen.queryByText(/Загрузка/)).toBeNull();
    });

    test('a failure is an error with retry, never an empty list', () => {
        const onRetry = jest.fn();
        render(<SalonListState {...base} error={new Error('offline')} onRetry={onRetry} />);
        fireEvent.press(screen.getByText('Повторить'));
        expect(onRetry).toHaveBeenCalled();
    });

    test('nothing for a search: «Ничего не нашли» with «Сбросить»', () => {
        const onClear = jest.fn();
        render(<SalonListState {...base} search="zzz" onClearSearch={onClear} />);
        expect(screen.getByText('Ничего не нашли')).toBeTruthy();
        expect(screen.getByText('Попробуйте другое слово: название, услугу или улицу.')).toBeTruthy();
        fireEvent.press(screen.getByText('Сбросить'));
        expect(onClear).toHaveBeenCalled();
    });

    test('nothing for a tile: «Пока никто не предлагает эту услугу» with «Показать все»', () => {
        const onClear = jest.fn();
        render(<SalonListState {...base} specialty="nails" onClearSpecialty={onClear} />);
        fireEvent.press(screen.getByText('Показать все'));
        expect(onClear).toHaveBeenCalled();
    });
});

describe('service tiles', () => {
    test('a toggle per specialty with its client word; the chosen one is selected, tapping it again clears', () => {
        const onChange = jest.fn();
        const tiles = [{ slug: 'hair' as const, salonCount: 3 }, { slug: 'brows_lashes' as const, salonCount: 1 }];
        const { rerender } = render(<ServiceTilesSection tiles={tiles} loading={false} value={null} onChange={onChange} />);
        expect(screen.getByLabelText('Брови и ресницы')).toBeTruthy();
        fireEvent.press(screen.getByTestId('home-tiles-hair'));
        expect(onChange).toHaveBeenCalledWith('hair');

        rerender(<ServiceTilesSection tiles={tiles} loading={false} value="hair" onChange={onChange} />);
        expect(screen.getByTestId('home-tiles-hair').props.accessibilityState).toMatchObject({ selected: true });
        fireEvent.press(screen.getByTestId('home-tiles-hair'));
        expect(onChange).toHaveBeenLastCalledWith(null);
    });

    test('loading shows four tile skeletons; no tiles render nothing', () => {
        const { rerender, toJSON } = render(<ServiceTilesSection tiles={[]} loading value={null} onChange={jest.fn()} />);
        expect(screen.getByTestId('home-tiles')).toBeTruthy();
        rerender(<ServiceTilesSection tiles={[]} loading={false} value={null} onChange={jest.fn()} />);
        expect(toJSON()).toBeNull();
    });

    test('one tile filters nothing: no row, unless it is the chosen one (audit U24)', () => {
        const one = [{ slug: 'hair' as const, salonCount: 3 }];
        const { rerender, toJSON } = render(<ServiceTilesSection tiles={one} loading={false} value={null} onChange={jest.fn()} />);
        expect(toJSON()).toBeNull();
        rerender(<ServiceTilesSection tiles={one} loading={false} value="hair" onChange={jest.fn()} />);
        expect(screen.getByTestId('home-tiles-hair')).toBeTruthy();
    });

    test('Kyrgyz and English tile words follow the direction table', () => {
        const ky = createTranslate('ky');
        const en = createTranslate('en');
        expect(ky('discovery.specialty.brows_lashes')).toBe('Каш жана кирпик');
        expect(ky('discovery.specialty.cosmetology')).toBe('Бетке кам көрүү');
        expect(en('discovery.specialty.cosmetology')).toBe('Facial care');
        expect(ky('discovery.home.question')).toBe('Эмне кылабыз?');
    });
});

describe('home model', () => {
    const today = '2026-12-09';
    const entry = (bizId: string, nearest: AvailabilityBusiness['nearest'], status: 'ok' | 'unavailable' = 'ok'): AvailabilityBusiness => ({
        bizId,
        tz: 'Asia/Bishkek',
        hasPromotion: false,
        nearest,
        branches: [{ branchId: `${bizId}-br`, status, window: { start: '09:00', end: '13:00' }, mask: '00110000', nearest }],
    });
    const biz = (id: string): HomeBusiness => ({ ...salon, id, slug: id });

    test('free on the day by start, then later; nothing known = one plain list', () => {
        const availability = new Map([
            ['a', entry('a', { branchId: 'a-br', day: today, startAt: '2026-12-09T05:00:00Z' })],
            ['b', entry('b', { branchId: 'b-br', day: today, startAt: '2026-12-09T04:00:00Z' })],
            ['c', entry('c', { branchId: 'c-br', day: '2026-12-10', startAt: '2026-12-10T04:00:00Z' })],
            ['d', entry('d', null)],
            ['e', entry('e', null, 'unavailable')],
        ]);
        const businesses = ['e', 'd', 'c', 'a', 'b'].map(biz);
        const sections = buildHomeSections({ businesses, availability, day: today, today, now: new Date('2026-12-09T04:30:00Z') });
        if (sections.kind !== 'split') throw new Error('split expected');
        expect(sections.free.map((item) => item.business.id)).toEqual(['b', 'a']);
        expect(sections.later.map((item) => item.business.id)).toEqual(['c', 'e', 'd']);
        // 04:00Z is 10:00 in Bishkek (UTC+6); now 04:30Z is 10:30 = 630 minutes.
        expect(sections.free[0].nearest).toEqual({ kind: 'time', time: '10:00', dayKind: 'today', day: today });
        expect(sections.free[0].strip).toEqual({ windowStart: 540, cells: maskToCells('00110000'), nowMinutes: 630 });
        expect(sections.later[0].nearest).toMatchObject({ kind: 'time', dayKind: 'tomorrow' });
        expect(sections.later[1].nearest).toEqual({ kind: 'unknown' });
        expect(sections.later[2].nearest).toEqual({ kind: 'none' });

        expect(buildHomeSections({ businesses, availability: null, day: today, today }).kind).toBe('plain');
        expect(buildHomeSections({ businesses, availability, day: today, today, plain: true }).kind).toBe('plain');
    });

    test('days are Bishkek calendar days: 14 of them, today / tomorrow / other', () => {
        const days = homeDays(today);
        expect(days).toHaveLength(14);
        expect(days[13]).toBe('2026-12-22');
        expect(addIsoDays('2026-12-31', 1)).toBe('2027-01-01');
        expect(dayChoiceOf(today, today)).toBe('today');
        expect(dayChoiceOf('2026-12-10', today)).toBe('tomorrow');
        expect(dayChoiceOf('2026-12-11', today)).toBe('other');
    });

    test('short dates are the website formatCalendarDayShort; lower case except English', () => {
        const now = new Date('2026-12-08T06:00:00Z');
        expect(formatShortDay('2026-12-11', 'ru', { now })).toBe('Пт, 11 дек.');
        expect(formatShortDay('2026-12-11', 'ru', { lower: true, now })).toBe('пт, 11 дек.');
        expect(formatShortDay('2026-12-11', 'ky', { now })).toBe('Жм, 11-декабрь');
        expect(formatShortDay('2026-12-11', 'ky', { lower: true, now })).toBe('жм, 11-декабрь');
        expect(formatShortDay('2026-12-11', 'en', { now })).toBe('Fri, Dec 11');
        expect(formatShortDay('2026-12-11', 'en', { lower: true, now })).toBe('Fri, Dec 11');
        for (const locale of ['ru', 'ky', 'en'] as const) {
            expect(formatShortDay('2027-01-04', locale, { now })).toBe(formatCalendarDayShort('2027-01-04', locale, now));
        }
    });

    test('recent searches: newest first, no repeats in any case, at most five', () => {
        expect(pushRecentSearch(['b', 'a'], ' A ')).toEqual(['A', 'b']);
        expect(pushRecentSearch(['1', '2', '3', '4', '5'], '6')).toEqual(['6', '1', '2', '3', '4']);
        expect(pushRecentSearch(['x'], '  ')).toEqual(['x']);
    });
});

describe('short address', () => {
    test('lists keep the street and house of a geocoder string', () => {
        expect(shortAddress('Кыргызстан, Ош, улица Ленина, 12')).toBe('улица Ленина, 12');
        expect(shortAddress('Ленина 1')).toBe('Ленина 1');
        expect(shortAddress('  ')).toBeNull();
        expect(shortAddress(null)).toBeNull();
    });
});

describe('Home header', () => {
    test('«Войти» opens sign-in', () => {
        render(<HomeHeaderSignIn />);
        fireEvent.press(screen.getByText('Войти'));
        expect(mockNavigate).toHaveBeenCalledWith('Auth', { screen: 'SignIn' });
    });

    test.each([false, true])('the language is in the header, signed in: %s', (hasSession) => {
        render(
            <NavigationSessionProvider value={{ session: null, hasSession }}>
                <HomeHeaderActions />
            </NavigationSessionProvider>,
        );
        expect(screen.getByLabelText('Язык: Русский')).toBeTruthy();
        expect(screen.queryByText('Войти') === null).toBe(hasSession);
    });
});
