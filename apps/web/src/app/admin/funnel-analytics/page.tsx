import FunnelAnalyticsClient from './FunnelAnalyticsClient';

import { AdminAnalyticsTabs } from '@/app/admin/_components/AdminAnalyticsTabs';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default function FunnelAnalyticsPage() {
    // The enclosing admin layout verifies the global super-admin role.
    // Global funnel analytics does not require a selected business.
    return (
        <>
            <div className="container mx-auto px-4 pt-8">
                <AdminAnalyticsTabs />
            </div>
            <FunnelAnalyticsClient />
        </>
    );
}
