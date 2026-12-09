import { withLocalizedMessages } from '@/lib/serverMessages';
import { runDashboardSuppliesBoardHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, manager board of a branch (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const GET = withLocalizedMessages(suppliesRoute('DashboardSupplies', '/api/dashboard/supplies', runDashboardSuppliesBoardHttp, { write: false }));
