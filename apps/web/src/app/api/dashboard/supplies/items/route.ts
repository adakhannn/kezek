import { withLocalizedMessages } from '@/lib/serverMessages';
import { runDashboardSupplyAddHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, manager adds an item (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const POST = withLocalizedMessages(suppliesRoute('DashboardSupplyAdd', '/api/dashboard/supplies/items', runDashboardSupplyAddHttp, { write: true }));
