import type { serverFavoritesRu } from './serverFavorites.ru';

// English server messages of favorites; see serverFavorites.ru.ts.
export const serverFavoritesEn: Record<keyof typeof serverFavoritesRu, string> = {
    'server.favorites.unavailable': 'Favorites are not available yet.',
    'server.favorites.invalid': 'Check the request data.',
    'server.favorites.unauthorized': 'Sign in to save favorites.',
    'server.favorites.notFound': 'The branch was not found or no longer takes bookings.',
    'server.favorites.limit': 'You already have {limit} businesses in Favorites — remove one to add a new one.',
    'server.favorites.busy': 'Favorites are being updated. Try again in a few seconds.',
    'server.favorites.failed': 'Could not update Favorites. Please try again.',
};
