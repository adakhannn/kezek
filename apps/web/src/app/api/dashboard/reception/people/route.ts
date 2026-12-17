import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runDeskPeopleHttp } from '@/lib/reception/ownerHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PUT(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () => withErrorHandler('ReceptionPeople', () => runDeskPeopleHttp(req)), '/api/dashboard/reception/people');
}
