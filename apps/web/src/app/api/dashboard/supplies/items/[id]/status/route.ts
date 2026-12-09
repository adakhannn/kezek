import { withLocalizedMessages } from '@/lib/serverMessages';
import { runDashboardSupplyStatusHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, manager marks an item (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const POST = withLocalizedMessages(suppliesRoute('DashboardSupplyStatus', '/api/dashboard/supplies/items/[id]/status', runDashboardSupplyStatusHttp, { write: true }));
