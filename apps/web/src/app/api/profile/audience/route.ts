export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runProfileAudienceHttp } from '@/lib/profileAudienceHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

/** Saves the signed-in client's catalog side (women, men or null); cookie or mobile Bearer session. */
export async function POST(req: Request) {
  return withRateLimit(req, RateLimitConfigs.normal, () =>
    withErrorHandler('ProfileAudience', async () => runProfileAudienceHttp(req)),
      "/api/profile/audience",
  );
}
