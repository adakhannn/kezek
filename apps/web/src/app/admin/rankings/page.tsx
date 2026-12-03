import { AdminRankingsClient } from './AdminRankingsClient';

export const dynamic = 'force-dynamic';

/** Super admin: the masters ranking thresholds and snapshots (docs/RATINGS_V2.md §3). The API checks access. */
export default function AdminRankingsPage() {
    return <AdminRankingsClient />;
}
