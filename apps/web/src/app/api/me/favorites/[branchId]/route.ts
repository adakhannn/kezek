import { favoritesRoute, runFavoriteAddHttp, runFavoriteRemoveHttp } from '@/lib/favorites/favoritesHttp';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Favorites, add / remove one branch (favorites CONTRACT §3A); contract in docs/api/CLIENT_AND_AUTH_FLOWS.md.
export const PUT = withLocalizedMessages(favoritesRoute('MeFavoriteAdd', '/api/me/favorites/[branchId]', runFavoriteAddHttp, { write: true }));
export const DELETE = withLocalizedMessages(favoritesRoute('MeFavoriteRemove', '/api/me/favorites/[branchId]', runFavoriteRemoveHttp, { write: true }));
