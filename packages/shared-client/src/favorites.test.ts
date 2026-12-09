import {
    FAVORITES_LIMIT,
    FAVORITE_ERROR_CODES,
    favoriteBookingTarget,
    isFavoriteErrorCode,
    isFavoritesUnavailable,
    type FavoriteItem,
} from './favorites';

function item(overrides: Partial<FavoriteItem> = {}): FavoriteItem {
    return {
        branchId: '11111111-1111-4111-8111-111111111111',
        bizId: '22222222-2222-4222-8222-222222222222',
        business: { slug: 'barber-x', name: 'Barber X', logoUrl: null, coverUrl: null, reviewAvg: null, reviewCount: 0 },
        branch: { name: 'Center', address: null, isActive: true },
        bookable: true,
        lastVisitAt: null,
        addedAt: '2026-12-10T05:00:00.000Z',
        ...overrides,
    };
}

describe('favorites shared constants (favorites CONTRACT §4A)', () => {
    test('limit and error codes are the contract values', () => {
        expect(FAVORITES_LIMIT).toBe(100);
        expect(FAVORITE_ERROR_CODES).toEqual([
            'favorite_limit', 'favorite_busy', 'not_found', 'validation', 'unauthorized', 'service_unavailable',
        ]);
    });

    test('the error-code guard accepts only listed codes', () => {
        for (const code of FAVORITE_ERROR_CODES) expect(isFavoriteErrorCode(code)).toBe(true);
        expect(isFavoriteErrorCode('FAVORITE_LIMIT')).toBe(false);
        expect(isFavoriteErrorCode('supply_busy')).toBe(false);
        expect(isFavoriteErrorCode(null)).toBe(false);
        expect(isFavoriteErrorCode(409)).toBe(false);
    });

    test('the feature is hidden on 503 / 404 of a server without it, not on busy or a real not_found', () => {
        expect(isFavoritesUnavailable(503, 'service_unavailable')).toBe(true);
        expect(isFavoritesUnavailable(503, null)).toBe(true);
        expect(isFavoritesUnavailable(503, 'favorite_busy')).toBe(false);
        expect(isFavoritesUnavailable(404, undefined)).toBe(true);
        expect(isFavoritesUnavailable(404, 'not_found')).toBe(false);
        // An anonymous probe answers 401 when the feature is on.
        expect(isFavoritesUnavailable(401, 'unauthorized')).toBe(false);
        expect(isFavoritesUnavailable(409, 'favorite_limit')).toBe(false);
        expect(isFavoritesUnavailable(500, 'internal')).toBe(false);
        expect(isFavoritesUnavailable(null, null)).toBe(false);
    });

    test('«Записаться» leads to the business with the branch, and is absent for a closed one', () => {
        expect(favoriteBookingTarget(item())).toEqual({ slug: 'barber-x', branchId: '11111111-1111-4111-8111-111111111111' });
        expect(favoriteBookingTarget(item({ bookable: false }))).toBeNull();
        expect(favoriteBookingTarget(item({ business: { ...item().business, slug: '' } }))).toBeNull();
    });
});
