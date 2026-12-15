/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { BRANCH_A, BRANCH_B, BRANCH_C, fail, favoriteItem, ok, routedFetch } from '@/__tests__/helpers/favoritesFixtures';
import { FAVORITES_HOME_LIMIT, FavoritesHomeBlock, FavoritesList, favoriteBookingHref } from '@/app/_components/favorites/FavoritesList';
import { FavoritesOwnerHomeStat, favoritesOwnerText } from '@/app/_components/favorites/FavoritesOwnerStats';
import { FavoritesRoot } from '@/app/_components/favorites/FavoritesRoot';
import { resetFavoritesStore } from '@/app/_components/favorites/favoritesStore';
import { en } from '@/app/_components/i18n/dictionaries/en';
import { ky } from '@/app/_components/i18n/dictionaries/ky';
import { ru } from '@/app/_components/i18n/dictionaries/ru';
import BranchesListClient from '@/app/dashboard/branches/BranchesListClient';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru: dictionary } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    const value = { locale: 'ru', t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key };
    return { useLanguage: () => value };
});

const tRu = (key: string) => (ru as Record<string, string>)[key] ?? key;

beforeEach(() => {
    resetFavoritesStore();
    window.history.replaceState(null, '', '/cabinet/favorites');
});

const items = [
    favoriteItem({ branchId: BRANCH_A, lastVisitAt: '2026-12-05T08:00:00Z' }),
    favoriteItem({
        branchId: BRANCH_B, bizId: 'biz-2', bookable: false,
        business: { slug: 'nails', name: 'Nails Pro', logoUrl: null, coverUrl: null, reviewAvg: null, reviewCount: 0 },
        branch: { name: 'Nails Pro', address: 'ул. Курманжан Датка, 7', isActive: false },
    }),
];

describe('cabinet list', () => {
    test('server order kept; «Записаться» to the booking on the branch; a grey row without it', async () => {
        routedFetch({ 'GET /api/me/favorites/ids': ok({ branchIds: [BRANCH_A, BRANCH_B] }), 'GET /api/me/favorites': ok({ items, limit: 100 }) });
        render(<FavoritesList />);
        const rows = await screen.findAllByTestId('favorite-row');
        expect(rows.map((row) => within(row).getAllByRole('link')[0].textContent)).toEqual(['Barber X', 'Nails Pro']);
        expect(within(rows[0]).getByTestId('favorite-book').getAttribute('href')).toBe(`/b/barber-x/booking?branch=${BRANCH_A}`);
        expect(within(rows[0]).getByText(/Центр/)).toBeTruthy();
        expect(rows[1].getAttribute('data-bookable')).toBe('false');
        expect(within(rows[1]).queryByTestId('favorite-book')).toBeNull();
        expect(within(rows[1]).getByText('Больше не принимает записи')).toBeTruthy();
        // The branch named like the salon is not repeated.
        expect(within(rows[1]).queryByText(/^Nails Pro ·/)).toBeNull();
    });

    test('remove leaves at once; a failed removal brings the row back with the message', async () => {
        routedFetch({
            'GET /api/me/favorites/ids': ok({ branchIds: [BRANCH_A, BRANCH_B] }),
            'GET /api/me/favorites': ok({ items, limit: 100 }),
            [`DELETE /api/me/favorites/${BRANCH_B}`]: ok({ favorite: false, removed: true, count: 1 }),
            [`DELETE /api/me/favorites/${BRANCH_A}`]: fail(500, 'internal', 'Не удалось сохранить'),
        });
        render(<><FavoritesList /><FavoritesRoot /></>);
        await screen.findAllByTestId('favorite-row');
        // Grey rows can still be removed.
        fireEvent.click(within(screen.getAllByTestId('favorite-row')[1]).getByTestId('favorite-remove'));
        await waitFor(() => expect(screen.getAllByTestId('favorite-row')).toHaveLength(1));
        fireEvent.click(within(screen.getAllByTestId('favorite-row')[0]).getByTestId('favorite-remove'));
        expect(await screen.findByText('Не удалось сохранить')).toBeTruthy();
        expect(screen.getAllByTestId('favorite-row')).toHaveLength(1);
    });

    test('empty, failed and off states', async () => {
        routedFetch({ 'GET /api/me/favorites/ids': ok({ branchIds: [] }), 'GET /api/me/favorites': ok({ items: [], limit: 100 }) });
        const { unmount } = render(<FavoritesList />);
        expect(await screen.findByText('Нажмите ♡ на странице заведения, чтобы оно появилось здесь')).toBeTruthy();
        unmount();

        resetFavoritesStore();
        const { set } = routedFetch({ 'GET /api/me/favorites/ids': ok({ branchIds: [] }), 'GET /api/me/favorites': fail(500, 'internal') });
        const second = render(<FavoritesList />);
        expect(await screen.findByTestId('favorites-error')).toBeTruthy();
        set('GET /api/me/favorites', ok({ items, limit: 100 }));
        fireEvent.click(screen.getByText('Повторить'));
        expect(await screen.findAllByTestId('favorite-row')).toHaveLength(2);
        second.unmount();

        resetFavoritesStore();
        routedFetch({ 'GET /api/me/favorites/ids': fail(503, 'service_unavailable'), 'GET /api/me/favorites': fail(503, 'service_unavailable') });
        render(<FavoritesList />);
        expect(await screen.findByTestId('favorites-off')).toBeTruthy();
    });

    test('booking target follows favoriteBookingTarget', () => {
        expect(favoriteBookingHref(items[0])).toBe(`/b/barber-x/booking?branch=${BRANCH_A}`);
        expect(favoriteBookingHref(items[1])).toBeNull();
    });
});

describe('home block', () => {
    test('first 6, «Все» → the cabinet list', async () => {
        const many = Array.from({ length: 8 }, (_, index) => favoriteItem({
            branchId: `${index}${BRANCH_C.slice(1)}`,
            business: { slug: `s${index}`, name: `Салон ${index}`, logoUrl: null, coverUrl: null, reviewAvg: null, reviewCount: 0 },
        }));
        routedFetch({ 'GET /api/me/favorites/ids': ok({ branchIds: many.map((item) => item.branchId) }), 'GET /api/me/favorites': ok({ items: many, limit: 100 }) });
        render(<FavoritesHomeBlock signedIn />);
        expect(await screen.findAllByTestId('favorite-tile')).toHaveLength(FAVORITES_HOME_LIMIT);
        expect(screen.getByText('Все').getAttribute('href')).toBe('/cabinet/favorites');
        expect(screen.getByText('Избранное')).toBeTruthy();
    });

    test('nothing when signed out (no request), empty or off', async () => {
        const { calls } = routedFetch({ 'GET /api/me/favorites/ids': fail(401, 'unauthorized') });
        const { container, unmount } = render(<FavoritesHomeBlock signedIn={false} />);
        await waitFor(() => expect(calls.some((call) => call.url === '/api/me/favorites/ids')).toBe(true));
        expect(calls.some((call) => call.url === '/api/me/favorites')).toBe(false);
        expect(container.innerHTML).toBe('');
        unmount();

        resetFavoritesStore();
        routedFetch({ 'GET /api/me/favorites/ids': fail(503, 'service_unavailable'), 'GET /api/me/favorites': fail(503, 'service_unavailable') });
        const off = render(<FavoritesHomeBlock signedIn />);
        await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
        expect(off.container.innerHTML).toBe('');
    });
});

describe('owner counts', () => {
    test('plural texts in three languages, «пока ни у кого» at 0', () => {
        expect(favoritesOwnerText(0, tRu, 'ru')).toBe('Пока ни у кого в избранном');
        expect([1, 3, 5, 21].map((n) => favoritesOwnerText(n, tRu, 'ru'))).toEqual([
            'В избранном у 1 клиента', 'В избранном у 3 клиентов', 'В избранном у 5 клиентов', 'В избранном у 21 клиента',
        ]);
        expect(favoritesOwnerText(2, (key) => (ky as Record<string, string>)[key], 'ky')).toBe('2 кардардын тандалгандарында');
        expect(favoritesOwnerText(1, (key) => (en as Record<string, string>)[key], 'en')).toBe('In favorites of 1 client');
        expect(favoritesOwnerText(4, (key) => (en as Record<string, string>)[key], 'en')).toBe('In favorites of 4 clients');
    });

    test('home line: from the home data, hidden on null, read itself when the field is absent', async () => {
        const { calls } = routedFetch({ 'GET /api/dashboard/favorites': ok({ total: 0, branches: [] }) });
        const first = render(<FavoritesOwnerHomeStat total={7} />);
        expect(screen.getByTestId('favorites-owner-stat').textContent).toBe('В избранном у 7 клиентов');
        first.unmount();
        const hidden = render(<FavoritesOwnerHomeStat total={null} />);
        expect(hidden.container.innerHTML).toBe('');
        hidden.unmount();
        expect(calls).toHaveLength(0);
        render(<FavoritesOwnerHomeStat />);
        expect((await screen.findByTestId('favorites-owner-stat')).textContent).toBe('Пока ни у кого в избранном');
    });

    test('branches list: a line per branch with clients, none at 0 or when off', async () => {
        routedFetch({ 'GET /api/dashboard/favorites': ok({ total: 3, branches: [{ branchId: BRANCH_A, count: 3 }] }) });
        const branches = [
            { id: BRANCH_A, name: 'Центр', address: null, is_active: true },
            { id: BRANCH_B, name: 'Юг', address: null, is_active: true },
        ];
        const { unmount } = render(<BranchesListClient branches={branches} canCreateBranch businessSlug="barber-x" businessName="Barber X" branchLimit={5} />);
        const lines = await screen.findAllByTestId('branch-favorites');
        expect(lines.map((line) => line.textContent)).toEqual(['В избранном у 3 клиентов']);
        unmount();

        routedFetch({ 'GET /api/dashboard/favorites': fail(503, 'service_unavailable') });
        render(<BranchesListClient branches={branches} canCreateBranch businessSlug="barber-x" businessName="Barber X" branchLimit={5} />);
        await waitFor(() => expect(global.fetch).toHaveBeenCalled());
        expect(screen.queryByTestId('branch-favorites')).toBeNull();
    });
});
