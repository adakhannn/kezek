import { withLocalizedMessages } from '@/lib/serverMessages';
import { runDashboardSupplyEditHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, manager edits an item (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const PATCH = withLocalizedMessages(suppliesRoute('DashboardSupplyEdit', '/api/dashboard/supplies/items/[id]', runDashboardSupplyEditHttp, { write: true }));
