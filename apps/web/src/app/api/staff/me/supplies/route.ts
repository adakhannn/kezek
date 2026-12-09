import { withLocalizedMessages } from '@/lib/serverMessages';
import { runStaffSuppliesBoardHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, master board of a branch (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const GET = withLocalizedMessages(suppliesRoute('StaffSupplies', '/api/staff/me/supplies', runStaffSuppliesBoardHttp, { write: false }));
