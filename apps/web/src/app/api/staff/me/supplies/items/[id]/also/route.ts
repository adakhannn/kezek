import { withLocalizedMessages } from '@/lib/serverMessages';
import { runStaffSupplyAlsoHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, master "also need" (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const POST = withLocalizedMessages(suppliesRoute('StaffSupplyAlso', '/api/staff/me/supplies/items/[id]/also', runStaffSupplyAlsoHttp, { write: true }));
