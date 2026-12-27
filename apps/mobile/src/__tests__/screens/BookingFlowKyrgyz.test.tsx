/**
 * The booking steps and the home screen in Kyrgyz: the language stored on the device is used.
 */
import React from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';

import { BookingProvider } from '../../contexts/BookingContext';
import { createTranslate, LanguageProvider } from '../../i18n';
import { setRequestLocale } from '../../i18n/locale';
import { LOCALE_STORAGE_KEY } from '../../i18n/localeStorage';
import { supabase } from '../../lib/supabase';
import BookingStep5Time from '../../screens/booking/BookingStep5Time';
import { formatBookingDateLabel, formatBookingPrice, formatShortMonth } from '../../screens/booking/bookingFormat';
import { NobodyPlate } from '../../screens/home/BoardMessages';
import { HomeFront } from '../../screens/home/HomeFront';
import { BARBERSHOP, NAILS } from '../homeAnswers';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: jest.fn(), replace: jest.fn(), dispatch: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }),
    useRoute: () => ({ params: { slug: 'test-business-slug' } }),
}));

jest.mock('../../lib/analytics', () => ({ trackMobileEvent: jest.fn() }));

function renderInKyrgyz(component: React.ReactElement) {
    return render(
        <LanguageProvider>
            <QueryClientProvider client={createTestQueryClient()}>
                <BookingProvider>{component}</BookingProvider>
            </QueryClientProvider>
        </LanguageProvider>,
    );
}

describe('booking flow in Kyrgyz', () => {
    jest.setTimeout(30000);

    beforeEach(() => {
        (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) =>
            key === LOCALE_STORAGE_KEY ? 'ky' : null,
        );
        (SecureStore.setItemAsync as jest.Mock).mockResolvedValue(undefined);
        (supabase.auth.getSession as jest.Mock).mockResolvedValue({ data: { session: null }, error: null });
    });

    afterEach(() => {
        (SecureStore.getItemAsync as jest.Mock).mockReset();
        setRequestLocale('ru');
    });

    test('«Убакыт» names today and an empty day in Kyrgyz, with no footer «Артка»', async () => {
        renderInKyrgyz(<BookingStep5Time />);

        expect(await screen.findByLabelText(/^Бүгүн, /, {}, { timeout: 15000 })).toBeTruthy();
        expect(screen.getByLabelText('2-кадам, бардыгы 3: Убакыт')).toBeTruthy();
        expect(await screen.findByText('Бул күнгө орун жок')).toBeTruthy();
        expect(screen.queryByText('Артка')).toBeNull();
        expect(screen.queryByText('Сегодня')).toBeNull();
    });

    test('the home speaks Kyrgyz, the kinds of services too', async () => {
        const nothing = jest.fn();
        renderInKyrgyz(
            <>
                <HomeFront
                    q=""
                    kind={null}
                    kinds={[BARBERSHOP, NAILS]}
                    audience={null}
                    audienceFailed={false}
                    isOffline={false}
                    visit={null}
                    onSearch={nothing}
                    onKind={nothing}
                    onAudience={nothing}
                    onMap={nothing}
                    onSearchFocus={nothing}
                />
                <NobodyPlate filters={{ q: '', kind: NAILS.slug, audience: 'men' }} kinds={[BARBERSHOP, NAILS]} onShowAll={nothing} onEverywhere={nothing} onOpenPlace={nothing} />
            </>,
        );

        expect(await screen.findByText('Убакыт тандап,\nкеле бериңиз', {}, { timeout: 15000 })).toBeTruthy();
        expect(screen.getByLabelText('Тейлөө жайлары картада')).toBeTruthy();
        expect(screen.getByPlaceholderText('Кызмат же аталыш')).toBeTruthy();
        expect(screen.getByText('Кимге: баарына')).toBeTruthy();
        expect(screen.getByText('Маникюр жана педикюр')).toBeTruthy();
        expect(screen.getByText('Азыр тандалганы: Маникюр жана педикюр, эркектерге.')).toBeTruthy();
        expect(screen.getByText('Баарын көрсөтүү')).toBeTruthy();
    });
});

describe('booking formatters', () => {
    test('Kyrgyz dates and prices are deterministic', () => {
        expect(formatBookingDateLabel('2026-11-23', 'ky')).toEqual({
            day: 23,
            month: 'ноябрь',
            weekday: 'Дш',
            dayMonth: '23-ноябрь',
        });
        expect(formatBookingDateLabel('2026-11-23', 'en').dayMonth).toBe('November 23');
        // The month under a day chip: short, a short name kept whole.
        expect(formatShortMonth('2026-12-01', 'ky')).toBe('дек.');
        expect(formatShortMonth('2026-05-01', 'ky')).toBe('май');
        expect(formatShortMonth('2026-12-01', 'ru')).toBe('дек.');
        expect(formatShortMonth('2026-12-01', 'en')).toBe('Dec');

        const ky = createTranslate('ky');
        expect(formatBookingPrice({ price_from: 500, price_to: null }, ky)).toBe('500 сомдон');
        expect(formatBookingPrice({ price_from: 500, price_to: 800 }, ky, { compact: true })).toBe('500–800 сом');
    });

    test('Russian prices keep the previous wording', () => {
        const ru = createTranslate('ru');
        expect(formatBookingPrice({ price_from: 500, price_to: null }, ru)).toBe('от 500 сом');
        expect(formatBookingPrice({ price_from: 500, price_to: null }, ru, { compact: true })).toBe('500 сом');
        expect(formatBookingPrice({ price_from: 500, price_to: 800 }, ru)).toBe('500–800 сом');
        expect(formatBookingPrice({ price_from: null, price_to: 800 }, ru, { compact: true })).toBe('до 800 сом');
        // 0 is a price that was not filled in.
        expect(formatBookingPrice({ price_from: 0, price_to: 0 }, ru)).toBeNull();
        expect(formatBookingPrice({ price_from: 0, price_to: 800 }, ru)).toBe('до 800 сом');
    });
});
