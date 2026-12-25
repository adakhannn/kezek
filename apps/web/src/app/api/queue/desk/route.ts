import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runDeskPhoneCloseHttp, runDeskPhoneHttp, runDeskPhoneOpenHttp } from '@/lib/reception/phoneHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The phone at the tablet of the reception (docs/RECEPTION_DESK.md); contract in docs/api. The question keeps a budget of its own, in memory.
export async function GET(req: Request) {
    return withErrorHandler('QueueDesk', () => runDeskPhoneHttp(req));
}

export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('QueueDeskOpen', () => runDeskPhoneOpenHttp(req)), '/api/queue/desk');
}

export async function DELETE(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('QueueDeskClose', () => runDeskPhoneCloseHttp(req)), '/api/queue/desk');
}
