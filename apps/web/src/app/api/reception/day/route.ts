import { runDeskLockedDay } from '@/lib/reception/screenHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
    return runDeskLockedDay(req);
}
