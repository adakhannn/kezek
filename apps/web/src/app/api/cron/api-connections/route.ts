import { runApiConnectionsCronHttp } from '@/lib/apiConnectionsCronHttpService';
import { withErrorHandler } from '@/lib/apiErrorHandler';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 15;

/** Every 20 seconds from pg_cron (`kezek_api_connections`): the connections of Supabase to the database stay ready (CRON_SETUP.md). */
export async function GET(req: Request) {
    return withErrorHandler('ApiConnectionsCron', () => runApiConnectionsCronHttp(req, process.env.CRON_SECRET || process.env.VERCEL_CRON_SECRET));
}
