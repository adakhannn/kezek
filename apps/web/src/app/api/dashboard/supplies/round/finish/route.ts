import { withLocalizedMessages } from '@/lib/serverMessages';
import { runSupplyFinishHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, finish the round, carry over the rest (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const POST = withLocalizedMessages(suppliesRoute('DashboardSupplyFinish', '/api/dashboard/supplies/round/finish', runSupplyFinishHttp, { write: true }));
