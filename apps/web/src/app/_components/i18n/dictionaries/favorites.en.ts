// «Избранное» (favorites SPEC A, CONTRACT §5A, §6): hearts, the home block, the cabinet list and the owner counts.
// The same keys and texts as the app's apps/mobile/src/i18n/dictionaries/favorites.*; a test keeps them equal.
import type { favoritesRu } from './favorites.ru';

export const favoritesEn: Record<keyof typeof favoritesRu, string> = {
    'favorites.title': 'Favorites',
    'favorites.add': 'Add to favorites',
    'favorites.remove': 'Remove from favorites',
    'favorites.added': 'Added to favorites',
    'favorites.removed': 'Removed from favorites',
    'favorites.pickBranch': 'Which branch to add?',
    'favorites.signIn': 'Sign in to save salons',
    'favorites.all': 'All',
    'favorites.book': 'Book',
    'favorites.unavailable': 'No longer takes bookings',
    'favorites.empty': 'Tap ♡ on a salon page to see it here',
    'favorites.offline': 'No connection — not saved',
    'favorites.error': 'Could not save. Please try again.',
    'favorites.owner.count.one': 'In favorites of {count} client',
    'favorites.owner.count.few': 'In favorites of {count} clients',
    'favorites.owner.count.many': 'In favorites of {count} clients',
    'favorites.owner.none': 'Not in anyone’s favorites yet',
};
