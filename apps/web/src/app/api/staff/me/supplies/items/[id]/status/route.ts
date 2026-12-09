import { withLocalizedMessages } from '@/lib/serverMessages';
import { runStaffSupplyStatusHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, master removes or restores an own item (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const POST = withLocalizedMessages(suppliesRoute('StaffSupplyStatus', '/api/staff/me/supplies/items/[id]/status', runStaffSupplyStatusHttp, { write: true }));
