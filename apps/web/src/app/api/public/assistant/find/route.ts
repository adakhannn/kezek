import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runHomeAssistantFindHttp } from '@/lib/assistant/homeAssistantService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/** The businesses that fit a visitor's own words (docs/assistant/ASSISTANT.md §v6). Its limits are in the service. */
export async function POST(req: Request) {
    return withErrorHandler('HomeAssistantFind', async () => runHomeAssistantFindHttp(req));
}
