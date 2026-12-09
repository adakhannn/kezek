import { withLocalizedMessages } from '@/lib/serverMessages';
import { runSupplyRoundDetailHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, one finished round (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const GET = withLocalizedMessages(suppliesRoute('DashboardSupplyRoundDetail', '/api/dashboard/supplies/history/[roundId]', runSupplyRoundDetailHttp, { write: false }));
