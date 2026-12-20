export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runGuestTelegramRemindersHttp } from '@/lib/guestTelegramRemindersHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export async function POST(req: Request, context: unknown) {
    return withRateLimit(
        req,
        RateLimitConfigs.normal,
        () => withErrorHandler('BookingsGuestTelegram', async () => runGuestTelegramRemindersHttp(req, context)),
        '/api/bookings/[id]/telegram-reminders',
    );
}
