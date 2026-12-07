import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import * as Location from 'expo-location';

import HomeScreen from '../../screens/HomeScreen';
import { apiRequest } from '../../lib/api';
import { createTestQueryClient } from '../testQueryClient';

let mockIsOffline = false;
const mockNavigate = jest.fn();

jest.mock('@react-navigation/native', () => ({
    NavigationContainer: ({ children }: { children: React.ReactNode }) => children,
    useNavigation: () => ({
        navigate: mockNavigate,
        goBack: jest.fn(),
    }),
}));

jest.mock('../../hooks/useNetworkStatus', () => ({
    useNetworkStatus: () => ({
        isOffline: mockIsOffline,
    }),
}));

jest.mock('../../lib/supabase', () => ({
    supabase: {
        auth: {
            getUser: jest.fn().mockResolvedValue({
                data: {
                    user: { id: 'test-user-id' },
                },
                error: null,
            }),
        },
    },
}));

jest.mock('../../lib/api', () => ({
    apiRequest: jest.fn(),
}));

const CATEGORY_ROWS = [
    { slug: 'hair', name_ru: 'Парикмахерская' },
    { slug: 'nails', name_ru: 'Маникюр' },
];

describe('HomeScreen', () => {
    const mockedApiRequest = apiRequest as jest.MockedFunction<typeof apiRequest>;
    const mockedLocation = Location as jest.Mocked<typeof Location>;

    const renderWithProviders = (component: React.ReactElement) => {
        const queryClient = createTestQueryClient();

        return render(
            <QueryClientProvider client={queryClient}>
                {component}
            </QueryClientProvider>,
        );
    };

    beforeEach(() => {
        mockIsOffline = false;
        mockNavigate.mockClear();
        mockedLocation.hasServicesEnabledAsync.mockResolvedValue(true);
        mockedLocation.requestForegroundPermissionsAsync.mockResolvedValue({
            status: 'granted',
            granted: true,
            canAskAgain: true,
            expires: 'never',
        } as Location.LocationPermissionResponse);
        mockedLocation.getCurrentPositionAsync.mockResolvedValue({
            coords: {
                latitude: 42.8746,
                longitude: 74.5698,
                altitude: null,
                accuracy: null,
                altitudeAccuracy: null,
                heading: null,
                speed: null,
            },
            timestamp: 0,
        } as Location.LocationObject);
        mockedLocation.getLastKnownPositionAsync.mockResolvedValue({
            coords: {
                latitude: 42.8746,
                longitude: 74.5698,
                altitude: null,
                accuracy: null,
                altitudeAccuracy: null,
                heading: null,
                speed: null,
            },
            timestamp: 0,
        } as Location.LocationObject);
        mockedApiRequest.mockImplementation(async (endpoint: string) => {
            if (endpoint.startsWith('/mobile/businesses')) {
                return [
                    {
                        id: 'biz-1',
                        name: 'Test Salon',
                        slug: 'test-salon',
                        address: 'Some street',
                        phones: ['+996555000111'],
                        categories: ['hair', 'nails'],
                        review_avg: 4.5, review_count: 12,
                    },
                ];
            }

            if (endpoint === '/mobile/bookings') {
                return [];
            }

            if (endpoint === '/mobile/categories') {
                return CATEGORY_ROWS;
            }

            if (endpoint.startsWith('/api/branches/nearby')) {
                return [];
            }

            return [];
        });
    });

    afterEach(() => {
        mockedApiRequest.mockReset();
        jest.clearAllMocks();
    });

    test('renders hero title', async () => {
        renderWithProviders(<HomeScreen />);

        expect(await screen.findByTestId('home-hero-title')).toBeTruthy();
    });

    test('shows upcoming booking times in the business time zone (ARCH-11)', async () => {
        mockedApiRequest.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/mobile/bookings') {
                return [
                    {
                        id: 'booking-almaty',
                        start_at: '2099-01-15T14:00:00Z',
                        end_at: '2099-01-15T15:00:00Z',
                        status: 'confirmed',
                        service: { name_ru: 'Almaty Cut' },
                        staff: null,
                        branch: { name: 'Almaty Branch', address: null },
                        business: { name: 'Almaty Salon', slug: 'almaty-salon', tz: 'Asia/Almaty' },
                    },
                ];
            }

            return [];
        });

        renderWithProviders(<HomeScreen />);

        // 14:00Z is 19:00 in Almaty (UTC+5); the Bishkek default would show 20:00.
        expect(await screen.findByText(/ • 19:00$/)).toBeTruthy();
        expect(screen.queryByText(/ • 20:00$/)).toBeNull();
    });

    test('renders loaded business list', async () => {
        renderWithProviders(<HomeScreen />);

        expect(await screen.findByText('Test Salon')).toBeTruthy();
        // No cover in the payload: the card keeps its logo layout.
        expect(screen.queryByTestId('home-cover-biz-1', { includeHiddenElements: true })).toBeNull();
    });

    test('a salon cover from the list payload (cover_url, «Обложка салона») tops its card', async () => {
        mockedApiRequest.mockImplementation(async (endpoint: string) => (endpoint.startsWith('/mobile/businesses')
            ? [{ id: 'biz-1', name: 'Test Salon', slug: 'test-salon', address: null, phones: null, categories: null, rating_score: null, cover_url: 'https://cdn.test/cover.jpg' }]
            : []));
        renderWithProviders(<HomeScreen />);

        expect(await screen.findByTestId('home-cover-biz-1', { includeHiddenElements: true })).toBeTruthy();
    });

    test('after the list: «Рядом со мной», the map and «Лучшие мастера», then the business row', async () => {
        renderWithProviders(<HomeScreen />);

        expect(await screen.findByText('Рядом со мной')).toBeTruthy();
        expect(screen.getByText('Салоны на карте')).toBeTruthy();
        expect(screen.getByTestId('home-top-masters')).toBeTruthy();
        expect(screen.getByText('Вы владелец салона?')).toBeTruthy();
        // No B2B card, no gradient block and no «CRM» tagline on the client home.
        expect(screen.queryByText('Найдите свой сервис')).toBeNull();
        expect(screen.getByText('Запишитесь в салон')).toBeTruthy();
    });

    test('opens the mobile branch map from nearby discovery', async () => {
        renderWithProviders(<HomeScreen />);

        fireEvent.press(await screen.findByText('Салоны на карте'));

        expect(mockNavigate).toHaveBeenCalledWith('Map');
    });

    test('loads nearby branches after location permission is granted', async () => {
        mockedApiRequest.mockImplementation(async (endpoint: string) => {
            if (endpoint.startsWith('/mobile/businesses')) {
                return [];
            }

            if (endpoint === '/mobile/bookings') {
                return [];
            }

            if (endpoint.startsWith('/api/branches/nearby')) {
                return {
                    ok: true,
                    data: [
                        {
                            id: 'branch-near-1',
                            businessId: 'biz-near-1',
                            businessName: 'Nearby Salon',
                            businessSlug: 'nearby-salon',
                            branchName: 'Main Branch',
                            address: 'Chui 1',
                            lat: 42.87,
                            lon: 74.56,
                            categoryId: 'cat-1',
                            categoryName: 'hair',
                            distanceKm: 1.2,
                        },
                    ],
                };
            }

            return [];
        });

        renderWithProviders(<HomeScreen />);

        fireEvent.press(await screen.findByText('Рядом со мной'));

        await waitFor(() => {
            expect(mockedLocation.requestForegroundPermissionsAsync).toHaveBeenCalled();
            expect(mockedApiRequest).toHaveBeenCalledWith(
                '/api/branches/nearby?lat=42.8746&lon=74.5698&limit=5&radiusKm=20',
            );
        });
        expect(await screen.findByText('Nearby Salon')).toBeTruthy();
        expect(await screen.findByText('1,2 км')).toBeTruthy();
    });

    test('falls back to last known location when current GPS lookup fails', async () => {
        mockedLocation.getCurrentPositionAsync.mockRejectedValueOnce(new Error('Location timeout'));
        mockedApiRequest.mockImplementation(async (endpoint: string) => {
            if (endpoint.startsWith('/mobile/businesses') || endpoint === '/mobile/bookings') {
                return [];
            }

            if (endpoint.startsWith('/api/branches/nearby')) {
                return [
                    {
                        id: 'branch-last-known',
                        businessId: 'biz-last-known',
                        businessName: 'Last Known Salon',
                        businessSlug: 'last-known-salon',
                        branchName: 'Center',
                        address: 'Lenina 1',
                        distanceKm: 2.4,
                    },
                ];
            }

            return [];
        });

        renderWithProviders(<HomeScreen />);

        fireEvent.press(await screen.findByText('Рядом со мной'));

        await waitFor(() => {
            expect(mockedLocation.getLastKnownPositionAsync).toHaveBeenCalled();
            expect(mockedApiRequest).toHaveBeenCalledWith(
                '/api/branches/nearby?lat=42.8746&lon=74.5698&limit=5&radiusKm=20',
            );
        });
        expect(await screen.findByText('Last Known Salon')).toBeTruthy();
    });

    test('shows a clear nearby permission denial state', async () => {
        mockedLocation.requestForegroundPermissionsAsync.mockResolvedValueOnce({
            status: 'denied',
            granted: false,
            canAskAgain: true,
            expires: 'never',
        } as Location.LocationPermissionResponse);

        renderWithProviders(<HomeScreen />);

        fireEvent.press(await screen.findByText('Рядом со мной'));

        expect(await screen.findByText(
            'Доступ к геолокации не разрешён. Можно попробовать ещё раз или выбрать бизнес из списка ниже.',
        )).toBeTruthy();
    });

    test('updates search input value', async () => {
        renderWithProviders(<HomeScreen />);

        const searchInput = await screen.findByTestId('home-search-input');
        fireEvent.changeText(searchInput, 'Salon');

        expect(searchInput.props.value).toBe('Salon');
    });

    test('debounces search requests while keeping input responsive', async () => {
        renderWithProviders(<HomeScreen />);

        const searchInput = await screen.findByTestId('home-search-input');
        fireEvent.changeText(searchInput, 'S');
        fireEvent.changeText(searchInput, 'Sa');
        fireEvent.changeText(searchInput, 'Salon');

        expect(searchInput.props.value).toBe('Salon');

        await waitFor(() => {
            expect(mockedApiRequest).toHaveBeenCalledWith('/mobile/businesses?search=Salon&page=1&limit=20');
        });
        expect(mockedApiRequest).not.toHaveBeenCalledWith('/mobile/businesses?search=S');
        expect(mockedApiRequest).not.toHaveBeenCalledWith('/mobile/businesses?search=Sa');
    });

    test('category chips and card tags show names, never slugs, also while the names fail to load', async () => {
        let categoriesAnswer: 'fail' | 'names' = 'fail';
        mockedApiRequest.mockImplementation(async (endpoint: string) => {
            if (endpoint.startsWith('/mobile/businesses')) {
                return [{ id: 'biz-1', name: 'Test Salon', slug: 'test-salon', address: null, phones: [], categories: ['zhenskaya-parikmaherskaya'], review_avg: null, review_count: 0 }];
            }
            if (endpoint === '/mobile/categories') {
                if (categoriesAnswer === 'fail') throw new Error('Network request failed');
                return [{ slug: 'zhenskaya-parikmaherskaya', name_ru: 'Женская парикмахерская' }];
            }
            return [];
        });

        const view = renderWithProviders(<HomeScreen />);
        expect(await screen.findByText('Test Salon')).toBeTruthy();
        // Without names: no chip and no tag with the raw slug.
        expect(screen.queryByText('zhenskaya-parikmaherskaya')).toBeNull();

        categoriesAnswer = 'names';
        view.unmount();
        renderWithProviders(<HomeScreen />);
        expect((await screen.findAllByText('Женская парикмахерская')).length).toBeGreaterThan(0);
        expect(screen.queryByText('zhenskaya-parikmaherskaya')).toBeNull();
    });

    test('applies a category filter', async () => {
        renderWithProviders(<HomeScreen />);

        // The chip, not the card's category tag (the tag only opens the business page).
        fireEvent.press(await screen.findByTestId('home-categories-hair'));

        await waitFor(() => {
            expect(mockedApiRequest).toHaveBeenCalledWith('/mobile/businesses?category=hair&page=1&limit=20');
        });
    });

    test('clears search and category from the empty state action', async () => {
        mockedApiRequest.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/mobile/businesses?page=1&limit=20') {
                return [
                    {
                        id: 'biz-1',
                        name: 'Test Salon',
                        slug: 'test-salon',
                        address: 'Some street',
                        phones: ['+996555000111'],
                        categories: ['hair'],
                        review_avg: 4.5, review_count: 12,
                    },
                ];
            }

            if (endpoint.startsWith('/mobile/businesses?')) {
                return [];
            }

            if (endpoint === '/mobile/categories') {
                return CATEGORY_ROWS;
            }

            return [];
        });

        renderWithProviders(<HomeScreen />);

        // The chip, not the card's category tag (the tag only opens the business page).
        fireEvent.press(await screen.findByTestId('home-categories-hair'));
        const searchInput = await screen.findByTestId('home-search-input');
        fireEvent.changeText(searchInput, 'missing');

        fireEvent.press(await screen.findByText('Сбросить фильтры'));

        expect(searchInput.props.value).toBe('');
        await waitFor(() => {
            expect(mockedApiRequest).toHaveBeenCalledWith('/mobile/businesses?page=1&limit=20');
        });
    });

    test('uses a virtualized list for business cards', async () => {
        const queryClient = createTestQueryClient();
        const view = render(
            <QueryClientProvider client={queryClient}>
                <HomeScreen />
            </QueryClientProvider>,
        );

        expect(await screen.findByText('Test Salon')).toBeTruthy();
        expect(view.UNSAFE_getByType(require('react-native').FlatList)).toBeTruthy();
    });

    test('loads the next business page when the virtualized list reaches its end', async () => {
        mockedApiRequest.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/mobile/businesses?page=1&limit=20') {
                return Array.from({ length: 20 }, (_, index) => ({
                    id: `biz-${index + 1}`,
                    name: `Salon ${index + 1}`,
                    slug: `salon-${index + 1}`,
                    address: 'Some street',
                    phones: null,
                    categories: ['hair'],
                    review_avg: 4.5, review_count: 12,
                }));
            }

            if (endpoint === '/mobile/businesses?page=2&limit=20') {
                return [
                    {
                        id: 'biz-21',
                        name: 'Salon 21',
                        slug: 'salon-21',
                        address: 'Some street',
                        phones: null,
                        categories: ['hair'],
                        review_avg: 4.5, review_count: 12,
                    },
                ];
            }

            return [];
        });

        const view = renderWithProviders(<HomeScreen />);
        await screen.findByText('Salon 1');

        const list = view.UNSAFE_getByType(require('react-native').FlatList);
        fireEvent(list, 'onEndReached');

        await waitFor(() => {
            expect(mockedApiRequest).toHaveBeenCalledWith('/mobile/businesses?page=2&limit=20');
            expect(list.props.data).toHaveLength(21);
        });
    });

    test('refetches businesses after recovering from offline network error', async () => {
        mockIsOffline = true;
        mockedApiRequest.mockImplementation(async (endpoint: string) => {
            if (endpoint.startsWith('/mobile/businesses')) {
                throw new Error('Network request failed');
            }

            return [];
        });

        const queryClient = createTestQueryClient();
        const view = render(
            <QueryClientProvider client={queryClient}>
                <HomeScreen />
            </QueryClientProvider>,
        );

        expect(await screen.findByText('Не удалось загрузить список')).toBeTruthy();

        mockedApiRequest.mockClear();
        mockedApiRequest.mockImplementation(async (endpoint: string) => {
            if (endpoint.startsWith('/mobile/businesses')) {
                return [
                    {
                        id: 'biz-restored',
                        name: 'Restored Salon',
                        slug: 'restored-salon',
                        address: 'Some street',
                        phones: null,
                        categories: ['hair'],
                        review_avg: 5, review_count: 12,
                    },
                ];
            }

            return [];
        });

        mockIsOffline = false;
        view.rerender(
            <QueryClientProvider client={queryClient}>
                <HomeScreen />
            </QueryClientProvider>,
        );

        expect(await screen.findByText('Restored Salon')).toBeTruthy();
        expect(mockedApiRequest).toHaveBeenCalledWith('/mobile/businesses?page=1&limit=20');
    });
});
