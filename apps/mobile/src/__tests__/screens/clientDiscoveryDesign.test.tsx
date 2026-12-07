/**
 * A1 client design (docs/design/CLIENT_DESIGN_DIRECTION.md §4.1): the salon card, the list states,
 * the short address and the Home header's «Войти».
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { BusinessCard, BusinessListSection } from '../../screens/home/DiscoverySections';
import { HomeHeaderSignIn } from '../../screens/home/HomeHeaderBar';
import type { HomeBusiness } from '../../screens/home/types';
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

const labels = { hair: 'Парикмахерская', nails: 'Маникюр', spa: 'СПА' };

beforeEach(() => mockNavigate.mockClear());

describe('salon card', () => {
    test('logo or monogram, name, «Новый салон», two categories, the short address, no phone', () => {
        render(<BusinessCard business={salon} onOpenBusiness={jest.fn()} categoryLabels={labels} />);
        expect(screen.getByText('Тестовый бизнес 2')).toBeTruthy();
        expect(screen.getByText('Новый салон')).toBeTruthy();
        expect(screen.getByText('Парикмахерская · Маникюр')).toBeTruthy();
        expect(screen.queryByText(/СПА/)).toBeNull();
        expect(screen.getByText('улица Алымбека датки, 212')).toBeTruthy();
        expect(screen.queryByText(/500 574 029/)).toBeNull();
        expect(screen.getByText('Т', { includeHiddenElements: true })).toBeTruthy();
    });

    test('a rated salon shows one quiet rating line', () => {
        render(<BusinessCard business={{ ...salon, review_avg: 4.8, review_count: 23 }} onOpenBusiness={jest.fn()} />);
        expect(screen.getByText('★ 4.8 · 23 отзыва')).toBeTruthy();
        expect(screen.queryByText('Новый салон')).toBeNull();
    });

    test('the whole card opens the salon, «Записаться» the flow', () => {
        const onOpen = jest.fn();
        const onBook = jest.fn();
        render(<BusinessCard business={salon} onOpenBusiness={onOpen} onBookBusiness={onBook} />);
        fireEvent.press(screen.getByLabelText(/^Тестовый бизнес 2\./));
        expect(onOpen).toHaveBeenCalledWith('test-2', 'Тестовый бизнес 2');
        fireEvent.press(screen.getByLabelText('Записаться в Тестовый бизнес 2'));
        expect(onBook).toHaveBeenCalledWith('test-2', 'Тестовый бизнес 2');
    });

    test('a cover shows on top when the salon has one; without it the card keeps its logo layout', () => {
        const { rerender } = render(<BusinessCard business={salon} onOpenBusiness={jest.fn()} />);
        expect(screen.queryByTestId('home-cover-b1', { includeHiddenElements: true })).toBeNull();
        rerender(<BusinessCard business={{ ...salon, cover_url: 'https://cdn.test/cover.jpg' }} onOpenBusiness={jest.fn()} />);
        expect(screen.getByTestId('home-cover-b1', { includeHiddenElements: true })).toBeTruthy();
    });
});

describe('salon list states', () => {
    const base = {
        businesses: [] as HomeBusiness[],
        isRefreshing: false,
        error: null,
        search: '',
        selectedCategory: null,
        onRetry: jest.fn(),
        onClearFilters: jest.fn(),
        onOpenBusiness: jest.fn(),
    };

    test('loading shows card-shaped skeletons, not a text placeholder', () => {
        render(<BusinessListSection {...base} isLoading />);
        expect(screen.getByTestId('home-salons-loading')).toBeTruthy();
        expect(screen.queryByText(/Загрузка/)).toBeNull();
    });

    test('a failure is an error with retry, never an empty list', () => {
        const onRetry = jest.fn();
        render(<BusinessListSection {...base} isLoading={false} error={new Error('offline')} onRetry={onRetry} />);
        fireEvent.press(screen.getByText('Повторить'));
        expect(onRetry).toHaveBeenCalled();
    });

    test('nothing for the filter: «Ничего не нашли» with «Сбросить фильтры»', () => {
        const onClear = jest.fn();
        render(<BusinessListSection {...base} isLoading={false} search="zzz" onClearFilters={onClear} />);
        expect(screen.getByText('Ничего не нашли')).toBeTruthy();
        fireEvent.press(screen.getByText('Сбросить фильтры'));
        expect(onClear).toHaveBeenCalled();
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
});
