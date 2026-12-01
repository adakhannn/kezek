import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runQuickBookGuestHttp } from '@/lib/quickBookGuestHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 30;

/**
 * Anonymous, so per address: 30/min lets a mobile-operator CGNAT address carry many guests. Abuse is
 * bounded by the Turnstile check and the per-phone / per-business limits of create_confirmed_booking
 * (package 3B; was the 10/min `public` preset).
 */
const GUEST_BOOKING_IP_LIMIT = { ...RateLimitConfigs.public, maxRequests: 30 };

export async function POST(req: Request) {
    return withRateLimit(req, GUEST_BOOKING_IP_LIMIT, async () =>
        withErrorHandler('QuickBookGuest', async () => runQuickBookGuestHttp(req)),
        "/api/quick-book-guest",
    );
}
