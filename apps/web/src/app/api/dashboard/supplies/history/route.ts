import { withLocalizedMessages } from '@/lib/serverMessages';
import { runSupplyHistoryHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, finished rounds of a branch (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const GET = withLocalizedMessages(suppliesRoute('DashboardSupplyHistory', '/api/dashboard/supplies/history', runSupplyHistoryHttp, { write: false }));
