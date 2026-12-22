/**
 * «Избранное» (favorites CONTRACT §5A, §7 mobile): the optimistic heart with its rollback toast, the branch
 * picker of a multi-branch salon, the signed-out intent kept across the sign-in (once, 30 minutes), the
 * hidden feature (503), the full list (order, grey rows, «Записаться», remove) and the owner's counts.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';
import type { FavoriteItem } from '@shared-client/favorites';
import type { Session } from '@supabase/supabase-js';

import { createTranslate, translatePlural } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { NavigationSessionProvider } from '../../../navigation/NavigationSessionContext';
import { BusinessFavoriteButton, BranchFavoriteButton } from '../../../screens/favorites/FavoriteHeart';
import FavoritesScreen, { FavoritesCabinetEntry, FavoritesHomeBlock } from '../../../screens/favorites/FavoritesScreen';
import { PendingFavoriteSync } from '../../../screens/favorites/PendingFavoriteSync';
import {
    PENDING_FAVORITE_KEY,
    PENDING_FAVORITE_TTL_MS,
    savePendingFavorite,
    takePendingFavorite,
} from '../../../screens/favorites/pendingFavorite';
import BranchesScreen from '../../../screens/manage/catalog/BranchesScreen';
import { createTestQueryClient } from '../../testQueryClient';

const mockNavigate = jest.fn();
const mockShowToast = jest.fn();
jest.mock('@react-navigation/native', () => ({
    ...jest.requireActual('@react-navigation/native'),
    useNavigation: () => ({ navigate: mockNavigate, popTo: mockNavigate, goBack: jest.fn() }),
}));
jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));
jest.setTimeout(30000);

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const store = new Map<string, string>();
const secure = SecureStore as jest.Mocked<typeof SecureStore>;

const B1 = '11111111-1111-4111-8111-111111111111';
const B2 = '22222222-2222-4222-8222-222222222222';
const SESSION = { user: { id: 'user-1' } } as unknown as Session;

type Route = (endpoint: string, init?: RequestInit) => unknown;

function mockRoutes(route: Route) {
    api.mockImplementation(async (endpoint: string, init?: RequestInit) => {
        const answer = route(endpoint, init);
        if (answer instanceof Error) throw answer;
        return answer as never;
    });
}

function httpError(status: number, error: string, message?: string) {
    return Object.assign(new Error(message ?? error), { status, details: { ok: false, error, ...(message ? { message } : {}) } });
}

const calls = (method: string) => api.mock.calls
    .filter(([, init]) => ((init as RequestInit | undefined)?.method ?? 'GET') === method)
    .map(([endpoint]) => endpoint);

function renderWith(node: React.ReactElement, { signedIn = true, client = createTestQueryClient() }: { signedIn?: boolean; client?: QueryClient } = {}) {
    const session = signedIn ? { session: SESSION, hasSession: true } : { session: null, hasSession: false };
    return render(
        <QueryClientProvider client={client}>
            <NavigationSessionProvider value={session}>{node}</NavigationSessionProvider>
        </QueryClientProvider>,
    );
}

function item(overrides: Partial<FavoriteItem> & { branchId: string }): FavoriteItem {
    return {
        bizId: 'biz-1',
        business: { slug: 'low-fade', name: 'Low Fade', logoUrl: null, coverUrl: null, reviewAvg: 4.8, reviewCount: 12 },
        branch: { name: 'Центр', address: 'Ош, ул. Ленина 1', isActive: true },
        bookable: true,
        lastVisitAt: null,
        addedAt: '2026-12-01T10:00:00Z',
        ...overrides,
    };
}

beforeEach(() => {
    jest.clearAllMocks();
    store.clear();
    secure.getItemAsync.mockImplementation(async (key: string) => store.get(key) ?? null);
    secure.setItemAsync.mockImplementation(async (key: string, value: string) => { store.set(key, value); });
    secure.deleteItemAsync.mockImplementation(async (key: string) => { store.delete(key); });
});

describe('the heart', () => {
    test('one branch: fills at once, PUT follows; DELETE removes it again', async () => {
        mockRoutes((endpoint, init) => {
            if (endpoint === '/api/me/favorites/ids') return { ok: true, data: { branchIds: [] } };
            if (init?.method === 'PUT') return { ok: true, data: { favorite: true, added: true, count: 1 } };
            if (init?.method === 'DELETE') return { ok: true, data: { favorite: false, removed: true, count: 0 } };
            return undefined;
        });
        renderWith(<BusinessFavoriteButton name="Low Fade" branches={[{ id: B1, name: 'Центр' }]} />);

        fireEvent.press(await screen.findByLabelText('Добавить Low Fade в избранное'));
        expect(await screen.findByLabelText('Убрать Low Fade из избранного')).toBeTruthy();
        await waitFor(() => expect(calls('PUT')).toEqual([`/api/me/favorites/${B1}`]));
        expect(mockShowToast).toHaveBeenCalledWith('Добавлено в избранное', 'success');

        fireEvent.press(screen.getByLabelText('Убрать Low Fade из избранного'));
        await waitFor(() => expect(calls('DELETE')).toEqual([`/api/me/favorites/${B1}`]));
        expect(await screen.findByLabelText('Добавить Low Fade в избранное')).toBeTruthy();
    });

    test('a refused add rolls back with the server text; no connection says «Нет сети»', async () => {
        const limit = 'В избранном уже 100 заведений — уберите одно, чтобы добавить новое.';
        let failure: Error = httpError(409, 'favorite_limit', limit);
        mockRoutes((endpoint, init) => {
            if (endpoint === '/api/me/favorites/ids') return { ok: true, data: { branchIds: [] } };
            if (init?.method === 'PUT') return failure;
            return undefined;
        });
        renderWith(<BranchFavoriteButton branchId={B1} name="Low Fade" />);

        fireEvent.press(await screen.findByLabelText('Добавить Low Fade в избранное'));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(limit, 'error'));
        expect(screen.getByLabelText('Добавить Low Fade в избранное')).toBeTruthy();

        failure = new Error('Network request failed');
        fireEvent.press(screen.getByLabelText('Добавить Low Fade в избранное'));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Нет сети — не удалось сохранить', 'error'));
        expect(screen.getByLabelText('Добавить Low Fade в избранное')).toBeTruthy();
    });

    test('several branches: the page heart opens the picker; a tick saves that branch', async () => {
        mockRoutes((endpoint, init) => {
            if (endpoint === '/api/me/favorites/ids') return { ok: true, data: { branchIds: [B2] } };
            if (init?.method === 'PUT') return { ok: true, data: { favorite: true, added: true, count: 2 } };
            return undefined;
        });
        renderWith(<BusinessFavoriteButton name="Low Fade" branches={[{ id: B1, name: 'Центр' }, { id: B2, name: 'Юг', address: 'Ош, Масалиева 5' }]} />);

        // Any saved branch fills the page heart.
        fireEvent.press(await screen.findByLabelText('Убрать Low Fade из избранного'));
        expect(await screen.findByText('Какой филиал добавить?')).toBeTruthy();
        expect(screen.getByTestId(`favorite-pick-${B2}`).props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
        fireEvent.press(screen.getByTestId(`favorite-pick-${B1}`));
        await waitFor(() => expect(calls('PUT')).toEqual([`/api/me/favorites/${B1}`]));
        expect(calls('DELETE')).toEqual([]);
    });

    test('signed out: the branch is kept and the sign-in opens; nothing is sent', async () => {
        mockRoutes((endpoint) => (endpoint === '/api/me/favorites/ids' ? httpError(401, 'unauthorized') : undefined));
        renderWith(<BranchFavoriteButton branchId={B1} name="Low Fade" />, { signedIn: false });

        fireEvent.press(await screen.findByLabelText('Добавить Low Fade в избранное'));
        await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('Auth', { screen: 'SignIn' }));
        expect(mockShowToast).toHaveBeenCalledWith('Войдите, чтобы сохранять в избранное', 'info');
        expect(JSON.parse(store.get(PENDING_FAVORITE_KEY) ?? '{}')).toEqual(expect.objectContaining({ branchId: B1 }));
        expect(calls('PUT')).toEqual([]);
    });

    test('the feature off (503 service_unavailable) or an older server (404) draws no heart', async () => {
        for (const failure of [httpError(503, 'service_unavailable'), httpError(404, 'not_found_route')]) {
            mockRoutes(() => failure);
            const view = renderWith(<BranchFavoriteButton branchId={B1} name="Low Fade" />);
            await waitFor(() => expect(api).toHaveBeenCalledWith('/api/me/favorites/ids'));
            await act(async () => undefined);
            expect(screen.queryByLabelText('Добавить Low Fade в избранное')).toBeNull();
            view.unmount();
        }
    });
});

describe('the intent across the sign-in', () => {
    test('kept once and dropped after 30 minutes', async () => {
        const at = Date.UTC(2026, 11, 10, 9, 0);
        await savePendingFavorite(B1, at);
        await expect(takePendingFavorite(at + 60_000)).resolves.toEqual({ branchId: B1, at });
        await expect(takePendingFavorite(at + 60_000)).resolves.toBeNull();

        await savePendingFavorite(B2, at);
        await expect(takePendingFavorite(at + PENDING_FAVORITE_TTL_MS + 1)).resolves.toBeNull();
        expect(store.has(PENDING_FAVORITE_KEY)).toBe(false);
    });

    test('after the sign-in the kept branch is added once with «Добавлено в избранное»', async () => {
        store.set(PENDING_FAVORITE_KEY, JSON.stringify({ branchId: B1, at: Date.now() }));
        mockRoutes((_endpoint, init) => (init?.method === 'PUT' ? { ok: true, data: { favorite: true, added: true, count: 1 } } : undefined));
        const client = createTestQueryClient();
        const view = renderWith(<PendingFavoriteSync userId={null} />, { client });
        await act(async () => undefined);
        expect(calls('PUT')).toEqual([]);

        view.rerender(
            <QueryClientProvider client={client}><PendingFavoriteSync userId="user-1" /></QueryClientProvider>,
        );
        await waitFor(() => expect(calls('PUT')).toEqual([`/api/me/favorites/${B1}`]));
        expect(mockShowToast).toHaveBeenCalledWith('Добавлено в избранное', 'success');

        view.rerender(<QueryClientProvider client={client}><PendingFavoriteSync userId="user-2" /></QueryClientProvider>);
        await act(async () => undefined);
        expect(calls('PUT')).toHaveLength(1);
    });
});

describe('the list', () => {
    const items = [
        item({ branchId: B1, lastVisitAt: '2026-12-05T10:00:00Z' }),
        item({
            branchId: B2,
            bizId: 'biz-2',
            business: { slug: 'closed', name: 'Closed Salon', logoUrl: null, coverUrl: null, reviewAvg: null, reviewCount: 0 },
            branch: { name: 'Closed Salon', address: null, isActive: false },
            bookable: false,
        }),
    ];

    function listRoutes(initial: FavoriteItem[] = items): Route {
        let list = initial;
        return (endpoint, init) => {
            if (endpoint === '/api/me/favorites/ids') return { ok: true, data: { branchIds: list.map((row) => row.branchId) } };
            if (endpoint === '/api/me/favorites') return { ok: true, data: { items: list, limit: 100 } };
            if (init?.method === 'DELETE') {
                list = list.filter((row) => !endpoint.endsWith(row.branchId));
                return { ok: true, data: { favorite: false, removed: true, count: list.length } };
            }
            return undefined;
        };
    }

    test('server order; a closed salon is grey without «Записаться»; «Записаться» opens the flow on the branch', async () => {
        mockRoutes(listRoutes());
        renderWith(<FavoritesScreen />);

        expect(await screen.findByText('Low Fade')).toBeTruthy();
        const rows = screen.getAllByTestId(/^favorite-item-/).map((node) => node.props.testID);
        expect(rows).toEqual([`favorite-item-${B1}`, `favorite-item-${B2}`]);
        expect(screen.getByText('Центр · Ош, ул. Ленина 1')).toBeTruthy();
        expect(screen.getByTestId(`favorite-unavailable-${B2}`)).toBeTruthy();
        expect(screen.queryByTestId(`favorite-book-${B2}`)).toBeNull();

        fireEvent.press(screen.getByTestId(`favorite-book-${B1}`));
        expect(mockNavigate).toHaveBeenCalledWith('Booking', { slug: 'low-fade', previewName: 'Low Fade', branch: B1 });
        fireEvent.press(screen.getByTestId(`favorite-open-${B2}`));
        expect(mockNavigate).toHaveBeenCalledWith('Business', { slug: 'closed', previewName: 'Closed Salon', branch: B2 });
    });

    test('the heart removes a row, even a closed one', async () => {
        mockRoutes(listRoutes());
        renderWith(<FavoritesScreen />);
        fireEvent.press(await screen.findByTestId(`favorite-remove-${B2}`));
        await waitFor(() => expect(calls('DELETE')).toEqual([`/api/me/favorites/${B2}`]));
        await waitFor(() => expect(screen.queryByTestId(`favorite-item-${B2}`)).toBeNull());
        expect(screen.getByTestId(`favorite-item-${B1}`)).toBeTruthy();
    });

    test('«nothing saved» is not shown before the first answer', async () => {
        let answer: () => void = () => undefined;
        const routes = listRoutes([]);
        api.mockImplementation(async (endpoint: string, init?: RequestInit) => {
            if (endpoint === '/api/me/favorites/ids') await new Promise<void>((resolve) => { answer = resolve; });
            return routes(endpoint, init) as never;
        });
        renderWith(<FavoritesScreen />);
        expect(screen.getByTestId('favorites-loading')).toBeTruthy();
        expect(screen.queryByTestId('favorites-empty')).toBeNull();
        await act(async () => { answer(); });
        expect(await screen.findByTestId('favorites-empty')).toBeTruthy();
    });

    test('empty: how to add one and the way to the catalogue; a failed read offers a retry', async () => {
        mockRoutes(listRoutes([]));
        const view = renderWith(<FavoritesScreen />);
        expect(await screen.findByText('Нажмите ♡ на странице заведения, чтобы оно появилось здесь')).toBeTruthy();
        fireEvent.press(screen.getByTestId('favorites-find'));
        expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Home' });
        view.unmount();

        let fail = true;
        const routes = listRoutes();
        mockRoutes((endpoint, init) => (endpoint === '/api/me/favorites' && fail ? httpError(500, 'internal') : routes(endpoint, init)));
        renderWith(<FavoritesScreen />);
        // A 5xx is read twice more before the error shows.
        expect(await screen.findByText('Не удалось загрузить избранное', {}, { timeout: 10000 })).toBeTruthy();
        fail = false;
        fireEvent.press(screen.getByTestId('favorites-error-retry'));
        expect(await screen.findByText('Low Fade')).toBeTruthy();
    });

    test('home shows the block only with saved branches; the cabinet entry counts them', async () => {
        mockRoutes(listRoutes());
        const view = renderWith(<><FavoritesHomeBlock /><FavoritesCabinetEntry /></>);
        expect(await screen.findByTestId('favorites-home-block')).toBeTruthy();
        expect(await screen.findByText('2 заведения')).toBeTruthy();
        fireEvent.press(screen.getByLabelText('Все'));
        expect(mockNavigate).toHaveBeenCalledWith('Favorites');
        view.unmount();

        mockRoutes(listRoutes([]));
        renderWith(<FavoritesHomeBlock />);
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/me/favorites'));
        await act(async () => undefined);
        expect(screen.queryByTestId('favorites-home-block')).toBeNull();
    });
});

describe('the owner', () => {
    test('«В избранном у N клиентов» in three languages', () => {
        const [ru, ky, en] = (['ru', 'ky', 'en'] as const).map(createTranslate);
        expect([1, 2, 5, 21].map((count) => translatePlural(ru, 'favorites.owner.count', count))).toEqual([
            'В избранном у 1 клиента', 'В избранном у 2 клиентов', 'В избранном у 5 клиентов', 'В избранном у 21 клиента',
        ]);
        expect(translatePlural(ky, 'favorites.owner.count', 3)).toBe('3 кардардын тандалгандарында');
        expect([1, 3].map((count) => translatePlural(en, 'favorites.owner.count', count))).toEqual([
            'In favorites of 1 client', 'In favorites of 3 clients',
        ]);
    });

    test('the branches list shows the count per branch, none at 0 or with the feature off', async () => {
        const overview = {
            branches: [
                { id: B1, name: 'Центр', address: 'Чуй 1', is_active: true },
                { id: B2, name: 'Юг', address: null, is_active: true },
            ],
            branchLimit: 3, isSuperAdmin: false, canManageBranches: true, canCreateBranch: true,
            businessSlug: 'low-fade', businessName: 'Low Fade',
            businessContacts: { contact_phone: null, contact_whatsapp: null, contact_email: null, website_url: null },
        };
        let favorites: unknown = { ok: true, data: { total: 4, branches: [{ branchId: B1, count: 4 }] } };
        // Without closed dates on the server the names of the branches stand in the list only.
        mockRoutes((endpoint) => (endpoint === '/api/dashboard/favorites' ? favorites
            : endpoint.includes('/branches/closures') ? { ok: true, data: { available: false } } : { ok: true, data: overview }));
        const props = {
            navigation: { navigate: mockNavigate },
            route: { key: 'k', name: 'ManageBranches', params: { bizId: 'biz-1', bizName: 'Low Fade', tz: null } },
        } as unknown as React.ComponentProps<typeof BranchesScreen>;
        const view = renderWith(<BranchesScreen {...props} />);
        expect(await screen.findByText('В избранном у 4 клиентов')).toBeTruthy();
        expect(screen.queryByTestId(`branch-favorites-${B2}`)).toBeNull();
        view.unmount();

        favorites = httpError(503, 'service_unavailable');
        renderWith(<BranchesScreen {...props} />);
        expect(await screen.findByText('Центр')).toBeTruthy();
        await act(async () => undefined);
        expect(screen.queryByTestId(`branch-favorites-${B1}`)).toBeNull();
    });
});
