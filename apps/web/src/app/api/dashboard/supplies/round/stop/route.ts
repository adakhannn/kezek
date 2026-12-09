import { withLocalizedMessages } from '@/lib/serverMessages';
import { runSupplyStopHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, back to the open list (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const POST = withLocalizedMessages(suppliesRoute('DashboardSupplyStop', '/api/dashboard/supplies/round/stop', runSupplyStopHttp, { write: true }));
