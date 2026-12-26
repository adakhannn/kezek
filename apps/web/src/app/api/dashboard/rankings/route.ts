export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runOwnerRankingsHttp } from '@/lib/rankings/rankingsHttpService';

/** The business's masters in the Kelchi rankings (owner and managers; cookie or mobile Bearer session). */
export async function GET() {
    return withErrorHandler('OwnerRankings', async () => runOwnerRankingsHttp());
}
