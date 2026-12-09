import { withLocalizedMessages } from '@/lib/serverMessages';
import { runSupplyStartHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, start shopping (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const POST = withLocalizedMessages(suppliesRoute('DashboardSupplyStart', '/api/dashboard/supplies/round/start', runSupplyStartHttp, { write: true }));
