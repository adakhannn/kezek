import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runDeskEnabledHttp } from '@/lib/reception/ownerHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The platform admin gives a business the reception desk, or takes it (docs/RECEPTION_DESK.md). */
export async function POST(req: Request, context: unknown) {
    return withErrorHandler('AdminBusinessReception', () => runDeskEnabledHttp(req, context));
}
