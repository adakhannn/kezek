/**
 * What the client's screens share when they look for a place (docs/design/CLIENT_DESIGN_DIRECTION.md §3.3, §5.8): the nearest time of a map
 * row, short dates, the short address, the kinds of services in three languages, and the header of the Home tab. The home itself:
 * HomeScreen, HomeTimes, HomeVisit and HomePhrasePlate.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { formatCalendarDayShort } from '@shared-client/visitFormat';

import { colors } from '../../constants/colors';
import { createTranslate } from '../../i18n';
import { NavigationSessionProvider } from '../../navigation/NavigationSessionContext';
import { HomeHeaderActions, HomeHeaderSignIn } from '../../screens/home/HomeHeaderBar';
import { formatShortDay, maskToCells, nearestBlockAt } from '../../screens/home/homeAvailability';
import { NearestTime, comingDay, nearestWhenText } from '../../screens/home/nearestTime';
import { shortAddress } from '../../utils/address';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate }),
}));

beforeEach(() => mockNavigate.mockClear());

const hidden = { includeHiddenElements: true };

describe('the nearest time of a map row', () => {
    const today = '2026-12-09';

    test('it stands in the salon\'s own day and time', () => {
        // 04:00Z is 10:00 in Bishkek (UTC+6) and 09:00 in Almaty (UTC+5).
        expect(nearestBlockAt('2026-12-09T04:00:00Z', 'Asia/Bishkek', today)).toEqual({ kind: 'time', time: '10:00', dayKind: 'today', day: today });
        expect(nearestBlockAt('2026-12-09T04:00:00Z', 'Asia/Almaty', today)).toMatchObject({ time: '09:00' });
        expect(nearestBlockAt('2026-12-10T04:00:00Z', null, today)).toMatchObject({ time: '10:00', dayKind: 'tomorrow' });
        expect(nearestBlockAt('2026-12-11T04:00:00Z', null, today)).toMatchObject({ dayKind: 'date', day: '2026-12-11' });
        expect(nearestBlockAt(null, null, today)).toEqual({ kind: 'none' });
        expect(nearestBlockAt('soon', null, today)).toEqual({ kind: 'unknown' });
    });

    test('«сегодня» in the colour of now, another day as «пт, 11 дек.», none as «Нет мест на 2 недели», unknown as nothing', () => {
        const { rerender, toJSON } = render(<NearestTime nearest={{ kind: 'time', time: '14:00', dayKind: 'today', day: today }} testID="time" />);
        expect(screen.getByText('14:00', hidden)).toBeTruthy();
        expect(StyleSheet.flatten(screen.getByText('сегодня', hidden).props.style).color).toBe(colors.availability.nowText);
        rerender(<NearestTime nearest={{ kind: 'time', time: '09:30', dayKind: 'date', day: '2026-12-11' }} testID="time" />);
        expect(screen.getByText('пт, 11 дек.', hidden)).toBeTruthy();
        rerender(<NearestTime nearest={{ kind: 'none' }} testID="time" />);
        expect(screen.getByText('Нет мест на 2 недели', hidden)).toBeTruthy();
        rerender(<NearestTime nearest={{ kind: 'unknown' }} testID="time" />);
        expect(toJSON()).toBeNull();
    });

    test('in one line for a screen reader', () => {
        const t = createTranslate('ru');
        expect(nearestWhenText({ kind: 'time', time: '14:00', dayKind: 'tomorrow', day: '2026-12-10' }, t)).toBe('завтра 14:00');
        expect(nearestWhenText({ kind: 'none' }, t)).toBeNull();
    });

    test('the mask of a day as cells', () => {
        expect(maskToCells('0011')).toEqual([false, false, true, true]);
    });
});

describe('short dates', () => {
    const now = new Date('2026-12-08T06:00:00Z');

    test('they are the website\'s formatCalendarDayShort; lower case except in English', () => {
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

    test('a day of the coming two weeks has no year, over the New Year too', () => {
        expect(comingDay('2027-01-04', 'ru')).toBe('Пн, 4 янв.');
        expect(comingDay('2027-01-04', 'ru', { lower: true })).toBe('пн, 4 янв.');
        expect(comingDay('2027-01-04', 'en')).toBe('Mon, Jan 4');
    });
});

test('the words of the services follow the table of the direction in Kyrgyz and English', () => {
    const ky = createTranslate('ky');
    const en = createTranslate('en');
    expect(ky('discovery.specialty.brows_lashes')).toBe('Каш жана кирпик');
    expect(ky('discovery.specialty.cosmetology')).toBe('Бетке кам көрүү');
    expect(en('discovery.specialty.cosmetology')).toBe('Facial care');
});

test('lists keep the street and the house of a geocoder\'s address', () => {
    expect(shortAddress('Кыргызстан, Ош, улица Ленина, 12')).toBe('улица Ленина, 12');
    expect(shortAddress('Ленина 1')).toBe('Ленина 1');
    expect(shortAddress('  ')).toBeNull();
    expect(shortAddress(null)).toBeNull();
});

describe('the header of the Home tab', () => {
    test('«Войти» opens the sign-in', () => {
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
