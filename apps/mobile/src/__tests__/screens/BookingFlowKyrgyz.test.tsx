/**
 * The booking steps and the home lists in Kyrgyz: the language stored on the device is used.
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
import BookingStep1Branch from '../../screens/booking/BookingStep1Branch';
import BookingStep5Time from '../../screens/booking/BookingStep5Time';
import { formatBookingDateLabel, formatBookingPrice, formatShortMonth } from '../../screens/booking/bookingFormat';
import { DiscoveryEntries, SalonListState } from '../../screens/home/DiscoverySections';
import { SearchDock } from '../../screens/home/SearchDock';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: jest.fn(), replace: jest.fn(), dispatch: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }),
    useRoute: () => ({ params: { slug: 'test-business-slug' } }),
}));

jest.mock('../../lib/analytics', () => ({ trackMobileEvent: jest.fn() }));

jest.mock('../../hooks/useBusinessWithBranches', () => ({
    useBusinessWithBranches: () => ({
        isLoading: false,
        data: {
            business: { id: 'test-business-id', name: 'Test Salon', slug: 'test-business-slug', review_avg: 4.8, review_count: 12 },
            branches: [{ id: 'branch-1', name: 'Main Branch', review_avg: 4.7, review_count: 12 }],
        },
    }),
}));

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

    test('the branch step names its progress in Kyrgyz and has no footer (a tap moves on)', async () => {
        renderInKyrgyz(<BookingStep1Branch />);

        expect(await screen.findByLabelText('1-кадам, бардыгы 3: Филиал', {}, { timeout: 15000 })).toBeTruthy();
        expect(screen.getByText('Main Branch')).toBeTruthy();
        expect(screen.queryByText('Улантуу')).toBeNull();
        expect(screen.queryByText('Дальше')).toBeNull();
    });

    test('«Убакыт» names today and an empty day in Kyrgyz, with no footer «Артка»', async () => {
        renderInKyrgyz(<BookingStep5Time />);

        expect(await screen.findByLabelText(/^Бүгүн, /, {}, { timeout: 15000 })).toBeTruthy();
        expect(screen.getByLabelText('2-кадам, бардыгы 3: Убакыт')).toBeTruthy();
        expect(await screen.findByText('Бул күнгө орун жок')).toBeTruthy();
        expect(screen.queryByText('Артка')).toBeNull();
        expect(screen.queryByText('Сегодня')).toBeNull();
    });

    test('home lists speak Kyrgyz', async () => {
        render(
            <LanguageProvider>
                <DiscoveryEntries
                    branches={[]}
                    status="idle"
                    error={null}
                    onRequestNearby={jest.fn()}
                    onOpenTopMasters={jest.fn()}
                    onOpenBusiness={jest.fn()}
                />
                <SalonListState
                    isLoading={false}
                    error={null}
                    search="kezek"
                    specialty={null}
                    onRetry={jest.fn()}
                    onClearSearch={jest.fn()}
                    onClearSpecialty={jest.fn()}
                />
                <SearchDock query="" onOpenSearch={jest.fn()} onOpenMap={jest.fn()} />
            </LanguageProvider>,
        );

        expect(await screen.findByText('Жанымда', {}, { timeout: 15000 })).toBeTruthy();
        expect(screen.getByLabelText('Салондор картада')).toBeTruthy();
        expect(screen.getByText('Салон, кызмат же дарек')).toBeTruthy();
        expect(screen.getByText('Эч нерсе табылган жок')).toBeTruthy();
        expect(screen.getByText('Тазалоо')).toBeTruthy();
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
    });
});
