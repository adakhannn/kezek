// «Избранное» (favorites SPEC A, CONTRACT §5A, §6): hearts, the home block, the cabinet list and the owner counts.
// The same keys and texts as the app's apps/mobile/src/i18n/dictionaries/favorites.*; the site UI engineer fills it
// (registered empty in the aggregators beforehand, so filling it touches no shared file).
import type { favoritesRu } from './favorites.ru';

export const favoritesEn: Record<keyof typeof favoritesRu, string> = {
};
