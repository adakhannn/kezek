import { favoritesRoute, runFavoriteIdsHttp } from '@/lib/favorites/favoritesHttp';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Favorites, the hearts' state and the availability probe (favorites CONTRACT §3A); contract in docs/api/CLIENT_AND_AUTH_FLOWS.md.
export const GET = withLocalizedMessages(favoritesRoute('MeFavoriteIds', '/api/me/favorites/ids', runFavoriteIdsHttp, { write: false }));
