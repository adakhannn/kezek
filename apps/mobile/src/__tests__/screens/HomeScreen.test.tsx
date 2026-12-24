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


describe('HomeScreen', () => {
    const mockedApiRequest = apiRequest as jest.MockedFunction<typeof apiRequest>;
    let mockRankingsOpen = true;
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
        mockRankingsOpen = true;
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

            // Audit P2: a city has a public top, so «Лучшие мастера» is offered.
            if (endpoint === '/rankings/periods') {
                return { ok: true, data: { periods: [], rankingsOpen: mockRankingsOpen, openCities: mockRankingsOpen ? ['osh'] : [] } };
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
        // The next visit is one compact row above the question (direction C §5.1).
        expect(await screen.findByText(/ • 19:00 · Almaty Salon$/)).toBeTruthy();
        expect(screen.queryByText(/ • 20:00/)).toBeNull();
    });

    test('a place in the live queue is not «the next visit»: its card has a time that moves', async () => {
        const row = (id: string, start: string, extra: Record<string, unknown> = {}) => ({
            id, start_at: `2099-01-15T${start}:00Z`, end_at: `2099-01-15T${start.replace(':00', ':30')}:00Z`, status: 'confirmed', service: { name_ru: 'Cut' }, staff: null,
            branch: { name: 'Center', address: null }, business: { name: 'Salon', slug: 'salon', tz: 'Asia/Bishkek' }, ...extra,
        });
        mockedApiRequest.mockImplementation(async (endpoint: string) => (endpoint === '/mobile/bookings' ? [row('place', '05:00', { walk_in: true }), row('by-time', '09:00')] : []));
        renderWithProviders(<HomeScreen />);
        expect(await screen.findByText(/ • 15:00 · Salon$/)).toBeTruthy();
        expect(screen.queryByText(/ • 11:00/)).toBeNull();
    });

    test('renders loaded business list', async () => {
        renderWithProviders(<HomeScreen />);

        expect(await screen.findByText('Test Salon')).toBeTruthy();
        // No cover and no logo in the payload: the 48 thumb draws the one-letter monogram.
        expect(screen.queryByTestId('home-salon-biz-1-thumb-cover', { includeHiddenElements: true })).toBeNull();
        expect(screen.getByTestId('home-salon-biz-1-thumb-monogram', { includeHiddenElements: true })).toBeTruthy();
    });

    test('a salon cover from the list payload (cover_url, «Обложка страницы») fills the row thumb', async () => {
        mockedApiRequest.mockImplementation(async (endpoint: string) => (endpoint.startsWith('/mobile/businesses')
            ? [{ id: 'biz-1', name: 'Test Salon', slug: 'test-salon', address: null, phones: null, categories: null, rating_score: null, cover_url: 'https://cdn.test/cover.jpg' }]
            : []));
        renderWithProviders(<HomeScreen />);

        expect(await screen.findByTestId('home-salon-biz-1-thumb-cover', { includeHiddenElements: true })).toBeTruthy();
    });

    test('after the lists: «Рядом со мной» and «Лучшие мастера», then the business row; the map is in the dock', async () => {
        renderWithProviders(<HomeScreen />);

        expect(await screen.findByText('Рядом со мной')).toBeTruthy();
        expect(await screen.findByTestId('home-top-masters')).toBeTruthy();
        expect(screen.getByText('Подключить бизнес')).toBeTruthy();
        expect(screen.getByText('Стать сотрудником')).toBeTruthy();
        expect(screen.getByTestId('home-search-dock')).toBeTruthy();
        expect(screen.getByLabelText('Заведения на карте')).toBeTruthy();
        // The question replaces the old hero line; no B2B card and no «CRM» tagline.
        expect(screen.getByText('Что сделаем?')).toBeTruthy();
        expect(screen.queryByText('Запишитесь онлайн')).toBeNull();
        expect(screen.queryByText('Найдите свой сервис')).toBeNull();
    });

    test('«Лучшие мастера» is hidden until some city has a public top (audit P2)', async () => {
        mockRankingsOpen = false;
        renderWithProviders(<HomeScreen />);
        expect(await screen.findByText('Рядом со мной')).toBeTruthy();
        await waitFor(() => expect(mockedApiRequest).toHaveBeenCalledWith('/rankings/periods', undefined));
        expect(screen.queryByTestId('home-top-masters')).toBeNull();
    });

    test('opens the mobile branch map from the search dock', async () => {
        renderWithProviders(<HomeScreen />);

        fireEvent.press(await screen.findByTestId('home-map'));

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
            'Доступ к геолокации не разрешён. Можно попробовать ещё раз или выбрать заведение из списка ниже.',
        )).toBeTruthy();
    });

    test('the dock opens the search sheet with the field', async () => {
        renderWithProviders(<HomeScreen />);

        fireEvent.press(await screen.findByTestId('home-search-open'));
        const searchInput = await screen.findByTestId('home-search-input');
        fireEvent.changeText(searchInput, 'Salon');

        expect(searchInput.props.value).toBe('Salon');
    });

    test('the sheet debounces its search while keeping the input responsive', async () => {
        renderWithProviders(<HomeScreen />);

        fireEvent.press(await screen.findByTestId('home-search-open'));
        const searchInput = await screen.findByTestId('home-search-input');
        fireEvent.changeText(searchInput, 'S');
        fireEvent.changeText(searchInput, 'Sa');
        fireEvent.changeText(searchInput, 'Salon');

        expect(searchInput.props.value).toBe('Salon');

        await waitFor(() => {
            expect(mockedApiRequest).toHaveBeenCalledWith('/mobile/businesses?search=Salon&page=1&limit=20');
        });
        expect(mockedApiRequest).not.toHaveBeenCalledWith('/mobile/businesses?search=S&page=1&limit=20');
        expect(mockedApiRequest).not.toHaveBeenCalledWith('/mobile/businesses?search=Sa&page=1&limit=20');
    });

    test('no tiles while no specialty has salons (prod today): the rest of home stays', async () => {
        renderWithProviders(<HomeScreen />);

        expect(await screen.findByText('Test Salon')).toBeTruthy();
        expect(screen.queryByTestId('home-tiles')).toBeNull();
        expect(screen.getByTestId('home-day')).toBeTruthy();
    });

    test('a tile filters the catalogue and the free time; tapping it again shows all salons', async () => {
        const base = mockedApiRequest.getMockImplementation()!;
        mockedApiRequest.mockImplementation(async (endpoint: string, init?: unknown) => {
            if (endpoint.startsWith('/public/specialties')) {
                return { ok: true, data: [{ slug: 'hair', salonCount: 2 }, { slug: 'brows_lashes', salonCount: 1 }, { slug: 'other', salonCount: 1 }, { slug: 'nails', salonCount: 0 }] };
            }
            return base(endpoint, init as never);
        });
        renderWithProviders(<HomeScreen />);

        const tile = await screen.findByTestId('home-tiles-hair');
        expect(screen.queryByTestId('home-tiles-other')).toBeNull();
        expect(screen.queryByTestId('home-tiles-nails')).toBeNull();
        fireEvent.press(tile);

        await waitFor(() => {
            expect(mockedApiRequest).toHaveBeenCalledWith('/mobile/businesses?specialty=hair&page=1&limit=20');
        });
        expect(screen.getByTestId('home-tiles-hair').props.accessibilityState).toMatchObject({ selected: true });

        fireEvent.press(screen.getByTestId('home-tiles-hair'));
        expect(screen.getByTestId('home-tiles-hair').props.accessibilityState).toMatchObject({ selected: false });
    });

    test('a search without results offers «Сбросить», which clears the query', async () => {
        mockedApiRequest.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/mobile/businesses?page=1&limit=20') {
                return [{ id: 'biz-1', name: 'Test Salon', slug: 'test-salon', address: 'Some street', phones: null, categories: ['hair'], review_avg: 4.5, review_count: 12 }];
            }
            if (endpoint.startsWith('/mobile/businesses?')) return [];
            return [];
        });

        renderWithProviders(<HomeScreen />);
        expect(await screen.findByText('Test Salon')).toBeTruthy();

        fireEvent.press(screen.getByTestId('home-search-open'));
        const searchInput = await screen.findByTestId('home-search-input');
        fireEvent.changeText(searchInput, 'missing');
        fireEvent(searchInput, 'submitEditing');

        expect(await screen.findByText('Ничего не нашли')).toBeTruthy();
        fireEvent.press(screen.getByText('Сбросить'));

        expect(await screen.findByText('Test Salon')).toBeTruthy();
        expect(mockedApiRequest).toHaveBeenCalledWith('/mobile/businesses?search=missing&page=1&limit=20');
    });

    test('uses a virtualized list for salon rows', async () => {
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
            // The «Салоны» title (no free time in this mock) and 21 rows.
            expect(list.props.data.filter((item: { type: string }) => item.type === 'row')).toHaveLength(21);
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
