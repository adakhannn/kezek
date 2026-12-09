import { withLocalizedMessages } from '@/lib/serverMessages';
import { runDashboardSupplyAlsoHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, manager "also need" (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const POST = withLocalizedMessages(suppliesRoute('DashboardSupplyAlso', '/api/dashboard/supplies/items/[id]/also', runDashboardSupplyAlsoHttp, { write: true }));
