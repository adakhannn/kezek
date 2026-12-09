import { favoritesRoute, runDashboardFavoritesHttp } from '@/lib/favorites/favoritesHttp';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Favorites, the owner's counters per branch (favorites CONTRACT §3A); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const GET = withLocalizedMessages(favoritesRoute('DashboardFavorites', '/api/dashboard/favorites', runDashboardFavoritesHttp, { write: false }));
