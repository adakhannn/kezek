import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runQuickHoldHttp } from '@/lib/quickHoldHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const maxDuration = 30;

export async function POST(req: Request) {
    return withRateLimit(req, { ...RateLimitConfigs.public, perSession: true }, async () =>
        withErrorHandler('QuickHold', async () => runQuickHoldHttp(req)),
        "/api/quick-hold",
    );
}
