import { favoritesRoute, runFavoritesListHttp } from '@/lib/favorites/favoritesHttp';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Favorites, the client's list (favorites CONTRACT §3A); contract in docs/api/CLIENT_AND_AUTH_FLOWS.md.
export const GET = withLocalizedMessages(favoritesRoute('MeFavorites', '/api/me/favorites', runFavoritesListHttp, { write: false }));
